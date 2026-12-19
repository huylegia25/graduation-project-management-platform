import { Inject, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import {
  LOCKOUT_DURATION_MS,
  LOCKOUT_THRESHOLD,
  LOCKOUT_WINDOW_MS,
} from './auth.constants.js';
import {
  fromEpochMs,
  isSessionUsable,
  revokeOpenFamilies,
  ts,
  UUID_PATTERN,
} from './auth-sql.js';

const TX_OPTIONS = { maxWait: 5_000, timeout: 10_000 } as const;

export type Role =
  'PLATFORM_ADMIN' | 'UNIVERSITY_ADMIN' | 'LECTURER' | 'STUDENT';

/** Credential-bearing view of a user; never leaves the service layer. */
export interface CredentialSubject {
  id: string;
  email: string;
  fullName: string;
  universityCode: string | null;
  role: Role;
  universityId: string | null;
  mustChangePassword: boolean;
  passwordHash: string;
  /** The version the password hash belongs to; a password change always raises it. */
  sessionVersion: number;
  isActive: boolean;
  universityActive: boolean;
  lockedUntil: Date | null;
}

/** Identity loaded from the database for each authenticated request. */
export interface AuthPrincipal {
  id: string;
  role: Role;
  universityId: string | null;
  email: string;
  fullName: string;
  mustChangePassword: boolean;
  sessionId: string;
  sessionVersion: number;
}

interface SubjectRow {
  id: string;
  email: string;
  full_name: string;
  university_code: string | null;
  role: Role;
  university_id: string | null;
  must_change_password: boolean;
  password_hash: string;
  session_version: number;
  is_active: boolean;
  university_ok: boolean;
  locked_until_ms: number | null;
}

const toSubject = (row: SubjectRow): CredentialSubject => ({
  id: row.id,
  email: row.email,
  fullName: row.full_name,
  universityCode: row.university_code,
  role: row.role,
  universityId: row.university_id,
  mustChangePassword: row.must_change_password,
  passwordHash: row.password_hash,
  sessionVersion: row.session_version,
  isActive: row.is_active,
  universityActive: row.university_ok,
  lockedUntil:
    row.locked_until_ms === null ? null : fromEpochMs(row.locked_until_ms),
});

/**
 * Database access for authentication. Every write is a single conditional
 * statement or a short transaction; no call holds a lock while a password is
 * hashed. The role and tenant of a request are only ever read here, from the
 * rows, never from a token.
 */
@Injectable()
export class AuthRepository {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  async findSubjectByEmail(email: string): Promise<CredentialSubject | null> {
    const rows = await this.database.getClient().$queryRaw<SubjectRow[]>`
      SELECT u.id, u.email, u.full_name, un.code AS university_code, u.role::text AS role,
             u.university_id, u.must_change_password, u.password_hash,
             u.session_version, u.is_active, (un.id IS NULL OR un.is_active) AS university_ok,
             (extract(epoch from u.locked_until) * 1000)::float8 AS locked_until_ms
        FROM users u
        LEFT JOIN universities un ON un.id = u.university_id
       WHERE u.email = ${email}`;
    return rows[0] ? toSubject(rows[0]) : null;
  }

  async findSubjectById(id: string): Promise<CredentialSubject | null> {
    if (!UUID_PATTERN.test(id)) {
      return null;
    }
    const rows = await this.database.getClient().$queryRaw<SubjectRow[]>`
      SELECT u.id, u.email, u.full_name, un.code AS university_code, u.role::text AS role,
             u.university_id, u.must_change_password, u.password_hash,
             u.session_version, u.is_active, (un.id IS NULL OR un.is_active) AS university_ok,
             (extract(epoch from u.locked_until) * 1000)::float8 AS locked_until_ms
        FROM users u
        LEFT JOIN universities un ON un.id = u.university_id
       WHERE u.id = ${id}::uuid`;
    return rows[0] ? toSubject(rows[0]) : null;
  }

  /**
   * Counts one failed attempt atomically. One UPDATE evaluates the counter
   * against the locked row, so concurrent failures cannot lose increments. An
   * attempt outside the 15 minute window restarts the count; the fifth inside
   * it sets locked_until. While a lock is active nothing is written, so
   * further attempts neither count nor extend it. The update is bound to the
   * session_version of the credentials that were checked: a failure against
   * an old password never touches the lockout state of the new one.
   */
  async recordFailedLogin(
    userId: string,
    observedVersion: number,
    now: Date,
  ): Promise<void> {
    const windowStart = ts(new Date(now.getTime() - LOCKOUT_WINDOW_MS));
    const lockUntil = ts(new Date(now.getTime() + LOCKOUT_DURATION_MS));
    const at = ts(now);
    await this.database.getClient().$executeRaw`UPDATE users SET
        failed_login_attempts = CASE
          WHEN first_failed_login_at IS NULL OR first_failed_login_at <= ${windowStart}
          THEN 1 ELSE failed_login_attempts + 1 END,
        first_failed_login_at = CASE
          WHEN first_failed_login_at IS NULL OR first_failed_login_at <= ${windowStart}
          THEN ${at} ELSE first_failed_login_at END,
        locked_until = CASE
          WHEN (CASE
                  WHEN first_failed_login_at IS NULL OR first_failed_login_at <= ${windowStart}
                  THEN 1 ELSE failed_login_attempts + 1 END) >= ${LOCKOUT_THRESHOLD}
          THEN ${lockUntil} ELSE locked_until END,
        updated_at = ${at}
      WHERE id = ${userId}::uuid
        AND session_version = ${observedVersion}
        AND is_active
        AND (locked_until IS NULL OR locked_until <= ${at})`;
  }

  /**
   * Revalidates the account right before tokens are issued and resets the
   * lockout counters. It succeeds only for the exact session_version the
   * verified password hash belonged to, so a password change, logout-all or
   * deactivation that committed in the meantime (each raises the version)
   * makes the login fail instead of producing a usable stale session. The
   * family insert re-checks the same conditions under a row lock.
   */
  async completeLogin(
    userId: string,
    verifiedVersion: number,
    now: Date,
  ): Promise<boolean> {
    const at = ts(now);
    const updated = await this.database.getClient().$executeRaw`UPDATE users SET
        failed_login_attempts = 0, first_failed_login_at = NULL, locked_until = NULL,
        last_login_at = ${at}, updated_at = ${at}
      WHERE id = ${userId}::uuid
        AND session_version = ${verifiedVersion}
        AND is_active
        AND (locked_until IS NULL OR locked_until <= ${at})
        AND (university_id IS NULL OR EXISTS (
              SELECT 1 FROM universities un
               WHERE un.id = users.university_id AND un.is_active))`;
    return updated === 1;
  }

  /**
   * The authoritative per-request check: loads the session family by sid and
   * the user (role, tenant, state) it belongs to, and returns a principal only
   * when the token's sub and sv match and the session is usable (not revoked,
   * not expired, current version, active user and university).
   */
  async loadPrincipal(
    sessionId: string,
    subject: string,
    version: number,
    now: Date,
  ): Promise<AuthPrincipal | null> {
    const rows = await this.database.getClient().$queryRaw<
      {
        user_id: string;
        family_version: number;
        expires_ms: number;
        revoked_ms: number | null;
        user_version: number;
        is_active: boolean;
        university_ok: boolean;
        role: Role;
        university_id: string | null;
        email: string;
        full_name: string;
        must_change_password: boolean;
      }[]
    >`SELECT f.user_id, f.session_version AS family_version,
             (extract(epoch from f.expires_at) * 1000)::float8 AS expires_ms,
             (extract(epoch from f.revoked_at) * 1000)::float8 AS revoked_ms,
             u.session_version AS user_version, u.is_active, u.role::text AS role,
             u.university_id, u.email, u.full_name, u.must_change_password,
             (un.id IS NULL OR un.is_active) AS university_ok
        FROM auth_session_families f
        JOIN users u ON u.id = f.user_id
        LEFT JOIN universities un ON un.id = u.university_id
       WHERE f.session_id = ${sessionId}`;
    const row = rows[0];
    if (!row || row.user_id !== subject || row.family_version !== version) {
      return null;
    }
    const usable = isSessionUsable(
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
      now,
    );
    if (!usable) {
      return null;
    }
    return {
      id: row.user_id,
      role: row.role,
      universityId: row.university_id,
      email: row.email,
      fullName: row.full_name,
      mustChangePassword: row.must_change_password,
      sessionId,
      sessionVersion: row.user_version,
    };
  }

  /**
   * Replaces the password in one transaction (no hashing happens inside it).
   * Lock order: user row exclusively, then the requesting session family
   * (shared). Under those locks it revalidates everything the earlier,
   * lock-free reads and the password verification assumed: the requesting
   * family exists, belongs to the user, is bound to the verified version and
   * is usable (not revoked or expired), the user and university are active, the
   * version still equals the one the current password was verified against,
   * and no lockout is active. Only then does it update the hash, raise
   * session_version, clear must_change_password and the lockout counters, and
   * revoke every open family. 'stale' and 'locked' change nothing.
   */
  async changePassword(
    userId: string,
    sessionId: string,
    verifiedVersion: number,
    newHash: string,
    now: Date,
  ): Promise<'changed' | 'stale' | 'locked'> {
    return this.database.getClient().$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          session_version: number;
          is_active: boolean;
          university_ok: boolean;
          locked_ms: number | null;
        }[]
      >`SELECT u.session_version, u.is_active, (un.id IS NULL OR un.is_active) AS university_ok,
               (extract(epoch from u.locked_until) * 1000)::float8 AS locked_ms
          FROM users u
          LEFT JOIN universities un ON un.id = u.university_id
         WHERE u.id = ${userId}::uuid
           FOR UPDATE OF u`;
      const row = rows[0];
      if (!row) {
        return 'stale';
      }
      if (row.locked_ms !== null && fromEpochMs(row.locked_ms) > now) {
        return 'locked';
      }
      const families = await tx.$queryRaw<
        {
          user_id: string;
          session_version: number;
          expires_ms: number;
          revoked_ms: number | null;
        }[]
      >`SELECT user_id, session_version,
               (extract(epoch from expires_at) * 1000)::float8 AS expires_ms,
               (extract(epoch from revoked_at) * 1000)::float8 AS revoked_ms
          FROM auth_session_families
         WHERE session_id = ${sessionId}
           FOR SHARE`;
      const family = families[0];
      if (
        !family ||
        family.user_id !== userId ||
        family.session_version !== verifiedVersion ||
        row.session_version !== verifiedVersion ||
        !isSessionUsable(
          {
            sessionVersion: family.session_version,
            expiresAt: fromEpochMs(family.expires_ms),
            revokedAt:
              family.revoked_ms === null
                ? null
                : fromEpochMs(family.revoked_ms),
          },
          {
            sessionVersion: row.session_version,
            isActive: row.is_active,
            universityActive: row.university_ok,
          },
          now,
        )
      ) {
        return 'stale';
      }
      const at = ts(now);
      await tx.$executeRaw`UPDATE users SET
          password_hash = ${newHash},
          session_version = session_version + 1,
          must_change_password = false,
          password_changed_at = ${at},
          failed_login_attempts = 0, first_failed_login_at = NULL, locked_until = NULL,
          updated_at = ${at}
        WHERE id = ${userId}::uuid`;
      await revokeOpenFamilies(tx, userId, 'PASSWORD_CHANGE', now);
      return 'changed';
    }, TX_OPTIONS);
  }
}
