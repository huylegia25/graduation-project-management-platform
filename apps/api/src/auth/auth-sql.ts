import { Prisma } from '../generated/prisma/client.js';
import type { RevokeReason } from './auth.constants.js';

export type Tx = Prisma.TransactionClient;

/*
 * Time handling. The Prisma pg adapter binds a Date as a zone-less value and
 * parses zone-qualified timestamps as UTC, so both directions are only correct
 * when the database session runs in UTC. To stay correct in any session time
 * zone, auth SQL never passes a Date directly: it binds the ISO-8601 UTC text
 * (ts) and reads instants as epoch milliseconds (EPOCH_MS columns -> Date).
 */
export const ts = (value: Date): Prisma.Sql =>
  Prisma.sql`${value.toISOString()}::timestamptz`;

export const fromEpochMs = (value: number | string | bigint): Date =>
  new Date(Number(value));

export interface AccountState {
  sessionVersion: number;
  isActive: boolean;
  universityActive: boolean;
}

export interface FamilyState {
  id: string;
  userId: string;
  sessionId: string;
  sessionVersion: number;
  expiresAt: Date;
  revokedAt: Date | null;
}

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The single definition of a usable session family (D-014): not revoked, not
 * expired, bound to the user's current session_version, and the user (and the
 * university, if any) active. Expiry is exclusive, as in the package.
 */
export function isSessionUsable(
  family: Pick<FamilyState, 'sessionVersion' | 'expiresAt' | 'revokedAt'>,
  account: AccountState,
  now: Date,
): boolean {
  return (
    family.revokedAt === null &&
    now.getTime() < family.expiresAt.getTime() &&
    family.sessionVersion === account.sessionVersion &&
    account.isActive &&
    account.universityActive
  );
}

/**
 * Locks the user row FOR SHARE and reads its state. While the lock is held no
 * writer can change the version or active flag (they need an exclusive row
 * lock), which is what makes the decision made under it authoritative.
 * Lock order for every operation: user, then family, then token.
 */
export async function lockAccountShared(
  tx: Tx,
  userId: string,
): Promise<AccountState | undefined> {
  const rows = await tx.$queryRaw<
    { session_version: number; is_active: boolean; university_ok: boolean }[]
  >`SELECT u.session_version, u.is_active, (un.id IS NULL OR un.is_active) AS university_ok
      FROM users u
      LEFT JOIN universities un ON un.id = u.university_id
     WHERE u.id = ${userId}::uuid
       FOR SHARE OF u`;
  const row = rows[0];
  return row
    ? {
        sessionVersion: row.session_version,
        isActive: row.is_active,
        universityActive: row.university_ok,
      }
    : undefined;
}

export async function lockFamilyShared(
  tx: Tx,
  familyId: string,
): Promise<FamilyState | undefined> {
  const rows = await tx.$queryRaw<
    {
      id: string;
      user_id: string;
      session_id: string;
      session_version: number;
      expires_ms: number;
      revoked_ms: number | null;
    }[]
  >`SELECT id, user_id, session_id, session_version,
           (extract(epoch from expires_at) * 1000)::float8 AS expires_ms,
           (extract(epoch from revoked_at) * 1000)::float8 AS revoked_ms
      FROM auth_session_families
     WHERE id = ${familyId}
       FOR SHARE`;
  const row = rows[0];
  return row
    ? {
        id: row.id,
        userId: row.user_id,
        sessionId: row.session_id,
        sessionVersion: row.session_version,
        expiresAt: fromEpochMs(row.expires_ms),
        revokedAt: row.revoked_ms === null ? null : fromEpochMs(row.revoked_ms),
      }
    : undefined;
}

/**
 * Revokes every open family of a user. Callers hold the user row lock
 * (FOR UPDATE) so the order is user, then families.
 */
export function revokeOpenFamilies(
  tx: Tx,
  userId: string,
  reason: RevokeReason,
  now: Date,
): Promise<number> {
  return tx.$executeRaw`UPDATE auth_session_families
       SET revoked_at = ${ts(now)}, revoke_reason = ${reason}
     WHERE user_id = ${userId}::uuid AND revoked_at IS NULL`;
}

/**
 * Takes the user row exclusively, raises session_version (which obsoletes
 * every existing family at once) and revokes the open families for the
 * evidence trail, all in the caller's transaction. Returns false when the
 * user does not exist.
 */
export async function invalidateUserSessions(
  tx: Tx,
  userId: string,
  reason: RevokeReason,
  now: Date,
): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
  if (locked.length === 0) {
    return false;
  }
  await tx.$executeRaw`UPDATE users
       SET session_version = session_version + 1, updated_at = ${ts(now)}
     WHERE id = ${userId}::uuid`;
  await revokeOpenFamilies(tx, userId, reason, now);
  return true;
}
