import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { DatabaseService } from '../database/database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  AUTH_CLOCK,
  OPAQUE_ID_PATTERN,
  systemClock,
  type AuthClock,
} from './auth.constants.js';
import {
  fromEpochMs,
  invalidateUserSessions,
  isSessionUsable,
  lockAccountShared,
  lockFamilyShared,
  ts,
  UUID_PATTERN,
  type Tx,
} from './auth-sql.js';
import {
  RefreshTokenRecordError,
  SessionNotCreatableError,
} from './auth-errors.js';
import { currentRevokeReason } from './revoke-reason.js';
import { currentNewSession } from './session-issuance.js';

const TX_OPTIONS = { maxWait: 5_000, timeout: 10_000 } as const;

type ClaimMap = Record<string, unknown>;

const isPlainObject = (value: unknown): value is ClaimMap =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const validDate = (value: unknown): value is Date =>
  value instanceof Date && Number.isFinite(value.getTime());

/**
 * The persistent RefreshTokenStore (the only one the application registers;
 * there is no in-memory fallback). It stores token digests only: the package
 * hands it the SHA-256 digest as the record id.
 *
 * Usability of a family is decided by the database rows (see isSessionUsable),
 * never by what a caller says. Every decision that must not race is made while
 * holding row locks taken in the fixed order user, family, token, so a
 * concurrent revocation or version bump either commits first (and is seen) or
 * waits until the decision commits.
 */
@Injectable()
export class PrismaRefreshTokenStore implements RefreshTokenStore {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuthenticationStorage) storage: AuthenticationStorage,
    @Optional()
    @Inject(AUTH_CLOCK)
    private readonly clock: AuthClock = systemClock,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const rows = await this.database.getClient().$queryRaw<
      {
        id: string;
        family_id: string;
        user_id: string;
        claims: unknown;
        created_ms: number;
        expires_ms: number;
        used_ms: number | null;
        family_expires_ms: number;
      }[]
    >`SELECT t.id, t.family_id, f.user_id, t.claims,
             (extract(epoch from t.created_at) * 1000)::float8 AS created_ms,
             (extract(epoch from t.expires_at) * 1000)::float8 AS expires_ms,
             (extract(epoch from t.used_at) * 1000)::float8 AS used_ms,
             (extract(epoch from f.expires_at) * 1000)::float8 AS family_expires_ms
        FROM auth_refresh_tokens t
        JOIN auth_session_families f ON f.id = t.family_id
       WHERE t.id = ${id}`;
    const row = rows[0];
    if (!row) {
      return undefined;
    }
    const record: RefreshTokenRecord = {
      id: row.id,
      familyId: row.family_id,
      userId: row.user_id,
      createdAt: fromEpochMs(row.created_ms),
      expiresAt: fromEpochMs(row.expires_ms),
      familyExpiresAt: fromEpochMs(row.family_expires_ms),
    };
    if (row.used_ms !== null) {
      record.usedAt = fromEpochMs(row.used_ms);
    }
    if (isPlainObject(row.claims)) {
      record.claims = row.claims;
    }
    return record;
  }

  /**
   * One transaction. An unknown family is created only inside the login
   * flow's withNewSession grant, from the record's own claims; a later token
   * must belong to the same user, the same family expiry and the same sid/sv.
   * A successor saved for a revoked or obsolete family is stored but unusable,
   * so a late save never revives a family, and an unknown family is never
   * created from a successor.
   */
  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    this.validate(record);
    await this.transact(async (tx) => {
      let family = await lockFamilyShared(tx, record.familyId);
      if (!family) {
        const { sid, sv } = this.firstTokenSession(record);
        const account = await lockAccountShared(tx, record.userId);
        if (
          !account ||
          !account.isActive ||
          !account.universityActive ||
          account.sessionVersion !== sv
        ) {
          throw new SessionNotCreatableError();
        }
        await tx.$executeRaw`INSERT INTO auth_session_families
            (id, user_id, session_id, session_version, created_at, expires_at)
          VALUES (${record.familyId}, ${record.userId}::uuid, ${sid}, ${sv},
                  ${ts(record.createdAt)}, ${ts(record.familyExpiresAt)})
          ON CONFLICT (id) DO NOTHING`;
        family = await lockFamilyShared(tx, record.familyId);
      }

      const claims = record.claims;
      if (!family) {
        throw new RefreshTokenRecordError('family unavailable');
      }
      if (family.userId !== record.userId) {
        throw new RefreshTokenRecordError('family belongs to another user');
      }
      if (family.expiresAt.getTime() !== record.familyExpiresAt.getTime()) {
        throw new RefreshTokenRecordError('family expiry differs');
      }
      if (
        (claims?.sid !== undefined && claims.sid !== family.sessionId) ||
        (claims?.sv !== undefined && claims.sv !== family.sessionVersion)
      ) {
        throw new RefreshTokenRecordError(
          'sid/sv claims differ from the family',
        );
      }

      const claimsJson = claims === undefined ? null : JSON.stringify(claims);
      await tx.$executeRaw`INSERT INTO auth_refresh_tokens
          (id, family_id, claims, created_at, expires_at, used_at)
        VALUES (${record.id}, ${record.familyId}, ${claimsJson}::jsonb,
                ${ts(record.createdAt)}, ${ts(record.expiresAt)},
                ${record.usedAt ? ts(record.usedAt) : Prisma.sql`NULL::timestamptz`})`;
    });
  }

  /**
   * Compare-and-set: succeeds once, and only while the family is usable. The
   * user and family rows are locked FOR SHARE before the decision and held to
   * commit, so a concurrent logout, logout-all, password change or
   * deactivation cannot slip between the check and the write (under READ
   * COMMITTED a plain UPDATE would not stop it).
   */
  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    return this.transact(async (tx) => {
      const owner = await tx.$queryRaw<
        { family_id: string; user_id: string; expires_ms: number }[]
      >`
        SELECT t.family_id, f.user_id,
               (extract(epoch from t.expires_at) * 1000)::float8 AS expires_ms
          FROM auth_refresh_tokens t
          JOIN auth_session_families f ON f.id = t.family_id
         WHERE t.id = ${id}`;
      if (!owner[0]) {
        return false;
      }
      // user_id and expires_at of a token never change, so reading them before the locks is safe.
      const account = await lockAccountShared(tx, owner[0].user_id);
      const family = await lockFamilyShared(tx, owner[0].family_id);
      // The clock is read after the locks: a token that expired while this
      // call waited for them must not be consumed.
      const now = this.clock();
      if (
        !account ||
        !family ||
        now.getTime() >= owner[0].expires_ms ||
        !isSessionUsable(family, account, now)
      ) {
        return false;
      }
      const updated = await tx.$executeRaw`UPDATE auth_refresh_tokens
           SET used_at = GREATEST(${ts(at)}, created_at)
         WHERE id = ${id} AND used_at IS NULL`;
      return updated === 1;
    });
  }

  /** Idempotent; the reason comes from the caller's scope, see withRevokeReason. */
  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    const reason = currentRevokeReason() ?? 'UNSPECIFIED';
    await this.database.getClient().$executeRaw`UPDATE auth_session_families
         SET revoked_at = ${ts(this.clock())}, revoke_reason = ${reason}
       WHERE id = ${familyId} AND revoked_at IS NULL`;
  }

  /**
   * Advisory read for the package's early refusal: true for any family that is
   * not usable, including a missing one. markRefreshTokenUsed is authoritative.
   */
  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const rows = await this.database.getClient().$queryRaw<
      {
        revoked_ms: number | null;
        expires_ms: number;
        family_version: number;
        user_version: number;
        is_active: boolean;
        university_ok: boolean;
      }[]
    >`SELECT (extract(epoch from f.revoked_at) * 1000)::float8 AS revoked_ms,
             (extract(epoch from f.expires_at) * 1000)::float8 AS expires_ms,
             f.session_version AS family_version,
             u.session_version AS user_version, u.is_active,
             (un.id IS NULL OR un.is_active) AS university_ok
        FROM auth_session_families f
        JOIN users u ON u.id = f.user_id
        LEFT JOIN universities un ON un.id = u.university_id
       WHERE f.id = ${familyId}`;
    const row = rows[0];
    if (!row) {
      return true;
    }
    return !isSessionUsable(
      {
        sessionVersion: row.family_version,
        expiresAt: fromEpochMs(row.expires_ms),
        revokedAt: row.revoked_ms === null ? null : fromEpochMs(row.revoked_ms),
      },
      {
        sessionVersion: row.user_version,
        isActive: row.is_active,
        universityActive: row.university_ok,
      },
      this.clock(),
    );
  }

  /**
   * Raises the user's session_version and revokes every open family in one
   * transaction. Families started later are unaffected: they are bound to the
   * new version. Unknown users are a no-op.
   */
  async revokeUserRefreshTokens(userId: string): Promise<void> {
    if (!UUID_PATTERN.test(userId)) {
      return;
    }
    const reason = currentRevokeReason() ?? 'LOGOUT_ALL';
    await this.transact((tx) =>
      invalidateUserSessions(tx, userId, reason, this.clock()),
    );
  }

  private transact<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.database.getClient().$transaction(work, TX_OPTIONS);
  }

  private validate(record: RefreshTokenRecord): void {
    if (
      !OPAQUE_ID_PATTERN.test(record.id) ||
      !OPAQUE_ID_PATTERN.test(record.familyId) ||
      !UUID_PATTERN.test(record.userId)
    ) {
      throw new RefreshTokenRecordError('malformed identifiers');
    }
    if (
      !validDate(record.createdAt) ||
      !validDate(record.expiresAt) ||
      !validDate(record.familyExpiresAt) ||
      (record.usedAt !== undefined && !validDate(record.usedAt))
    ) {
      throw new RefreshTokenRecordError('invalid timestamps');
    }
    if (
      record.expiresAt.getTime() <= record.createdAt.getTime() ||
      record.expiresAt.getTime() > record.familyExpiresAt.getTime()
    ) {
      throw new RefreshTokenRecordError('inconsistent expiry');
    }
    if (record.claims !== undefined && !isPlainObject(record.claims)) {
      throw new RefreshTokenRecordError('claims must be an object');
    }
  }

  /** sid/sv for a new family; only a record matching the login flow's grant qualifies. */
  private firstTokenSession(record: RefreshTokenRecord): {
    sid: string;
    sv: number;
  } {
    const { sid, sv } = record.claims ?? {};
    if (
      typeof sid !== 'string' ||
      !OPAQUE_ID_PATTERN.test(sid) ||
      typeof sv !== 'number' ||
      !Number.isSafeInteger(sv) ||
      sv < 1
    ) {
      throw new RefreshTokenRecordError('missing or invalid sid/sv claims');
    }
    const grant = currentNewSession();
    if (
      !grant ||
      grant.userId !== record.userId ||
      grant.sid !== sid ||
      grant.sv !== sv
    ) {
      throw new RefreshTokenRecordError('family creation is not authorized');
    }
    return { sid, sv };
  }
}
