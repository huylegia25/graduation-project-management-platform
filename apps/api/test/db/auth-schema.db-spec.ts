import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestDatabase,
  MIGRATION_1,
  MIGRATION_2,
  MIGRATION_3,
  replayMigrations,
  runPrisma,
  type TestDatabase,
} from './harness.js';

const API_ROLES = ['anon', 'authenticated', 'service_role'];
const AUTH_TABLES = [
  'universities',
  'users',
  'auth_session_families',
  'auth_refresh_tokens',
];
const HASH = 'scrypt$synthetic-test-hash-not-a-real-credential';
const FAMILY_A = 'familyAAAAAAAAAAAAAAAAAA';
const SID_A = 'sessionAAAAAAAAAAAAAAAAA';
const T0 = '2026-01-01T00:00:00.000Z';
const T_1H = '2026-01-01T01:00:00.000Z';
const T_1D = '2026-01-02T00:00:00.000Z';
const T_7D = '2026-01-08T00:00:00.000Z';

/** Runs one statement and returns its SQLSTATE, or 'ok'. Autocommit, so no aborted transaction. */
async function sqlstate(
  client: pg.Client,
  text: string,
  values: unknown[] = [],
): Promise<string> {
  try {
    await client.query(text, values);
    return 'ok';
  } catch (error) {
    return (error as { code?: string }).code ?? 'error';
  }
}

async function canAs(
  db: TestDatabase,
  role: string,
  sql: string,
): Promise<string> {
  const admin = await db.admin();
  try {
    await admin.query('BEGIN');
    await admin.query(`SET LOCAL ROLE ${role}`);
    try {
      await admin.query(sql);
      return 'ok';
    } catch (error) {
      return (error as { code?: string }).code ?? 'error';
    }
  } finally {
    await admin.query('ROLLBACK').catch(() => undefined);
    await admin.end();
  }
}

describe('authentication schema (migration 3)', () => {
  let db: TestDatabase;
  let client: pg.Client;
  let seq = 0;

  const newUniversity = async (code = `uni-${++seq}`): Promise<string> => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO universities (code, name, updated_at) VALUES ($1, $2, now()) RETURNING id`,
      [code, `University ${code}`],
    );
    return rows[0].id;
  };

  const newUser = async (
    role: string,
    universityId: string | null,
    email = `user${++seq}@example.test`,
  ): Promise<string> => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO users (role, university_id, email, full_name, password_hash, updated_at)
       VALUES ($1::user_role, $2, $3, 'Test User', $4, now()) RETURNING id`,
      [role, universityId, email, HASH],
    );
    return rows[0].id;
  };

  const newFamily = (
    userId: string,
    id: string,
    sessionId: string,
    version = 1,
    expiresAt = T_1D,
  ) =>
    client.query(
      `INSERT INTO auth_session_families (id, user_id, session_id, session_version, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, userId, sessionId, version, T0, expiresAt],
    );

  beforeAll(async () => {
    db = await createTestDatabase();
    await replayMigrations(db, [MIGRATION_1, MIGRATION_2, MIGRATION_3]);
    client = await db.owner();
  });

  afterAll(async () => {
    await client?.end();
    await db?.drop();
  });

  describe('universities', () => {
    it('requires normalized, unique codes and non-blank names', async () => {
      const insert = (code: string, name = 'Name') =>
        sqlstate(
          client,
          `INSERT INTO universities (code, name, updated_at) VALUES ($1, $2, now())`,
          [code, name],
        );
      expect(await insert('hcmute')).toBe('ok');
      expect(await insert('hcmute')).toBe('23505');
      for (const bad of ['HCMUTE2', ' x1', 'x_1', '-x', 'x-', '']) {
        expect(await insert(bad), bad).toBe('23514');
      }
      expect(await insert('blankname', ' ')).toBe('23514');
      expect(await insert('padded', ' Padded ')).toBe('23514');
      const { rows } = await client.query(
        `SELECT is_active FROM universities WHERE code = 'hcmute'`,
      );
      expect(rows[0].is_active).toBe(true);
    });
  });

  describe('users', () => {
    it('enforces the role to university relationship', async () => {
      const uni = await newUniversity();
      await expect(newUser('PLATFORM_ADMIN', null)).resolves.toBeTruthy();
      for (const role of ['UNIVERSITY_ADMIN', 'LECTURER', 'STUDENT']) {
        await expect(newUser(role, uni)).resolves.toBeTruthy();
        const without = sqlstate(
          client,
          `INSERT INTO users (role, email, full_name, password_hash, updated_at)
           VALUES ($1::user_role, $2, 'X', $3, now())`,
          [role, `none-${role}@example.test`, HASH],
        );
        expect(await without, `${role} without university`).toBe('23514');
      }
      const withUni = sqlstate(
        client,
        `INSERT INTO users (role, university_id, email, full_name, password_hash, updated_at)
         VALUES ('PLATFORM_ADMIN', $1, 'pa-uni@example.test', 'X', $2, now())`,
        [uni, HASH],
      );
      expect(await withUni).toBe('23514');
      expect(
        await sqlstate(
          client,
          `INSERT INTO users (role, email, full_name, password_hash, updated_at)
           VALUES ('OWNER', 'bad-role@example.test', 'X', $1, now())`,
          [HASH],
        ),
      ).toBe('22P02');
    });

    it('rejects an unknown university and a role or university change without a session bump', async () => {
      expect(
        await sqlstate(
          client,
          `INSERT INTO users (role, university_id, email, full_name, password_hash, updated_at)
           VALUES ('STUDENT', gen_random_uuid(), 'orphan@example.test', 'X', $1, now())`,
          [HASH],
        ),
      ).toBe('23503');
      const uni = await newUniversity();
      const other = await newUniversity();
      const id = await newUser('STUDENT', uni);
      expect(
        await sqlstate(
          client,
          `UPDATE users SET university_id = $2 WHERE id = $1`,
          [id, other],
        ),
      ).toBe('23000');
      expect(
        await sqlstate(
          client,
          `UPDATE users SET university_id = $2, session_version = session_version + 1 WHERE id = $1`,
          [id, other],
        ),
      ).toBe('ok');
      expect(
        await sqlstate(
          client,
          `UPDATE users SET role = 'PLATFORM_ADMIN', university_id = NULL, session_version = session_version + 1 WHERE id = $1`,
          [id],
        ),
      ).toBe('ok');
    });

    it('stores globally unique, normalized emails', async () => {
      const uni = await newUniversity();
      const insert = (email: string) =>
        sqlstate(
          client,
          `INSERT INTO users (role, university_id, email, full_name, password_hash, updated_at)
           VALUES ('STUDENT', $1, $2, 'X', $3, now())`,
          [uni, email, HASH],
        );
      expect(await insert('unique.one@example.test')).toBe('ok');
      expect(await insert('unique.one@example.test')).toBe('23505');
      for (const bad of [
        'Mixed.Case@example.test',
        ' pad@example.test',
        'two words@example.test',
        'no-at-sign',
        '@example.test',
        'a@b@c.test',
      ]) {
        expect(await insert(bad), bad).toBe('23514');
      }
      // Global uniqueness holds across universities.
      const second = await newUniversity();
      expect(
        await sqlstate(
          client,
          `INSERT INTO users (role, university_id, email, full_name, password_hash, updated_at)
           VALUES ('LECTURER', $1, 'unique.one@example.test', 'X', $2, now())`,
          [second, HASH],
        ),
      ).toBe('23505');
    });

    it('applies lockout and credential defaults and validates their invariants', async () => {
      const id = await newUser('PLATFORM_ADMIN', null);
      const { rows } = await client.query(
        `SELECT is_active, must_change_password, session_version, failed_login_attempts,
                first_failed_login_at, locked_until FROM users WHERE id = $1`,
        [id],
      );
      expect(rows[0]).toEqual({
        is_active: true,
        must_change_password: false,
        session_version: 1,
        failed_login_attempts: 0,
        first_failed_login_at: null,
        locked_until: null,
      });
      const set = (sql: string) => sqlstate(client, sql, [id]);
      expect(
        await set(
          `UPDATE users SET failed_login_attempts = 1 WHERE id = $1`,
        ),
      ).toBe('23514');
      expect(
        await set(
          `UPDATE users SET failed_login_attempts = 1, first_failed_login_at = now() WHERE id = $1`,
        ),
      ).toBe('ok');
      expect(
        await set(`UPDATE users SET failed_login_attempts = -1 WHERE id = $1`),
      ).toBe('23514');
      expect(
        await set(
          `UPDATE users SET password_hash = 'short', session_version = session_version + 1 WHERE id = $1`,
        ),
      ).toBe('23514');
    });

    it('keeps session_version monotonic and forces a bump for credential and state changes', async () => {
      const uni = await newUniversity();
      const id = await newUser('LECTURER', uni);
      const run = (sql: string) => sqlstate(client, sql, [id]);
      expect(
        await run(`UPDATE users SET session_version = 0 WHERE id = $1`),
      ).toBe('23000');
      expect(
        await run(
          `UPDATE users SET password_hash = '${HASH}-new' WHERE id = $1`,
        ),
      ).toBe('23000');
      expect(
        await run(`UPDATE users SET is_active = false WHERE id = $1`),
      ).toBe('23000');
      expect(
        await run(
          `UPDATE users SET password_hash = '${HASH}-new', session_version = session_version + 1 WHERE id = $1`,
        ),
      ).toBe('ok');
      expect(
        await run(
          `UPDATE users SET is_active = false, session_version = session_version + 1 WHERE id = $1`,
        ),
      ).toBe('ok');
      // Non-credential updates (login bookkeeping) need no bump.
      expect(
        await run(`UPDATE users SET last_login_at = now() WHERE id = $1`),
      ).toBe('ok');
      // Reactivation does not require a bump but the version never goes back.
      expect(
        await run(`UPDATE users SET is_active = true WHERE id = $1`),
      ).toBe('ok');
      expect(
        await run(`UPDATE users SET session_version = 1 WHERE id = $1`),
      ).toBe('23000');
      expect(await run(`UPDATE users SET id = gen_random_uuid() WHERE id = $1`)).toBe(
        '23000',
      );
    });

    it('restricts deleting a university that still has users', async () => {
      const uni = await newUniversity();
      await newUser('STUDENT', uni);
      expect(
        await sqlstate(client, `DELETE FROM universities WHERE id = $1`, [uni]),
      ).toBe('23503');
    });

    it('raises every user session_version when a university is deactivated', async () => {
      const uni = await newUniversity();
      const other = await newUniversity();
      const a = await newUser('UNIVERSITY_ADMIN', uni);
      const b = await newUser('STUDENT', uni);
      const c = await newUser('STUDENT', other);
      await client.query(
        `UPDATE universities SET is_active = false WHERE id = $1`,
        [uni],
      );
      const { rows } = await client.query<{ id: string; session_version: number }>(
        `SELECT id, session_version FROM users WHERE id = ANY($1::uuid[])`,
        [[a, b, c]],
      );
      const version = new Map(rows.map((r) => [r.id, r.session_version]));
      expect(version.get(a)).toBe(2);
      expect(version.get(b)).toBe(2);
      expect(version.get(c)).toBe(1);
    });
  });

  describe('session families', () => {
    it('binds a family to an active user and the current session_version', async () => {
      const uni = await newUniversity();
      const user = await newUser('STUDENT', uni);
      await newFamily(user, FAMILY_A, SID_A, 1);

      const attempt = (version: number, suffix: string) =>
        sqlstate(
          client,
          `INSERT INTO auth_session_families (id, user_id, session_id, session_version, created_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [`family${suffix}`.padEnd(24, 'x'), user, `sid${suffix}`.padEnd(24, 'x'), version, T0, T_1D],
        );
      expect(await attempt(2, 'v2')).toBe('23000');
      expect(await attempt(0, 'v0')).toBe('23000');

      await client.query(
        `UPDATE users SET session_version = 2 WHERE id = $1`,
        [user],
      );
      expect(await attempt(1, 'stale')).toBe('23000');
      expect(await attempt(2, 'fresh')).toBe('ok');
    });

    it('rejects families for unknown, inactive, or deactivated-university users', async () => {
      const insert = (userId: string, tag: string) =>
        sqlstate(
          client,
          `INSERT INTO auth_session_families (id, user_id, session_id, session_version, created_at, expires_at)
           VALUES ($1, $2, $3, 1, $4, $5)`,
          [`fam${tag}`.padEnd(24, 'x'), userId, `sid${tag}`.padEnd(24, 'x'), T0, T_1D],
        );
      expect(await insert('00000000-0000-4000-8000-000000000000', 'ghost')).toBe(
        '23000',
      );
      const inactiveUni = await newUniversity();
      const user = await newUser('STUDENT', inactiveUni);
      await client.query(
        `UPDATE universities SET is_active = false WHERE id = $1`,
        [inactiveUni],
      );
      expect(await insert(user, 'uni')).toBe('23000');
      const uni = await newUniversity();
      const off = await newUser('LECTURER', uni);
      await client.query(
        `UPDATE users SET is_active = false, session_version = session_version + 1 WHERE id = $1`,
        [off],
      );
      expect(await insert(off, 'off')).toBe('23000');
      const platform = await newUser('PLATFORM_ADMIN', null);
      expect(await insert(platform, 'plat')).toBe('ok');
    });

    it('enforces id formats, unique session ids, and expiry invariants', async () => {
      const user = await newUser('PLATFORM_ADMIN', null);
      const insert = (
        id: string,
        sid: string,
        created = T0,
        expires = T_1D,
      ) =>
        sqlstate(
          client,
          `INSERT INTO auth_session_families (id, user_id, session_id, session_version, created_at, expires_at)
           VALUES ($1, $2, $3, 1, $4, $5)`,
          [id, user, sid, created, expires],
        );
      expect(await insert('ok-family-id-0123456789', 'ok-session-id-0123456789')).toBe('ok');
      expect(await insert('ok-family-id-0123456789', 'other-session-0123456789')).toBe('23505');
      expect(await insert('other-family-0123456789', 'ok-session-id-0123456789')).toBe('23505');
      expect(await insert('short', 'sidsidsidsidsidsidsid')).toBe('23514');
      expect(await insert('bad family id !!!!!!!!', 'sidsidsidsidsidsidsid')).toBe('23514');
      expect(await insert('fam-expiry-equal-0123456', 'sid-expiry-equal-0123456', T0, T0)).toBe('23514');
      expect(await insert('fam-expiry-7d-0123456789', 'sid-expiry-7d-0123456789', T0, T_7D)).toBe('ok');
      expect(
        await insert('fam-expiry-8d-0123456789', 'sid-expiry-8d-0123456789', T0, '2026-01-08T00:00:01.000Z'),
      ).toBe('23514');
    });

    it('keeps revocation write-once and forbids changing anything else', async () => {
      const user = await newUser('PLATFORM_ADMIN', null);
      await newFamily(user, 'revoke-family-0123456789', 'revoke-session-0123456789');
      const id = 'revoke-family-0123456789';
      const run = (sql: string) => sqlstate(client, sql, [id]);
      expect(
        await run(`UPDATE auth_session_families SET revoked_at = now() WHERE id = $1`),
      ).toBe('23514');
      expect(
        await run(
          `UPDATE auth_session_families SET revoked_at = now(), revoke_reason = 'BOGUS' WHERE id = $1`,
        ),
      ).toBe('23514');
      expect(
        await run(`UPDATE auth_session_families SET expires_at = expires_at + interval '1 hour' WHERE id = $1`),
      ).toBe('23000');
      expect(
        await run(`UPDATE auth_session_families SET session_version = 5 WHERE id = $1`),
      ).toBe('23000');
      expect(
        await run(
          `UPDATE auth_session_families SET revoked_at = now(), revoke_reason = 'LOGOUT' WHERE id = $1`,
        ),
      ).toBe('ok');
      expect(
        await run(
          `UPDATE auth_session_families SET revoked_at = NULL, revoke_reason = NULL WHERE id = $1`,
        ),
      ).toBe('23000');
      expect(
        await run(
          `UPDATE auth_session_families SET revoke_reason = 'LOGOUT_ALL' WHERE id = $1`,
        ),
      ).toBe('23000');
    });

    it('is never deleted together with its user (evidence is retained)', async () => {
      const user = await newUser('PLATFORM_ADMIN', null);
      await newFamily(user, 'retain-family-0123456789', 'retain-session-0123456789');
      expect(
        await sqlstate(client, `DELETE FROM users WHERE id = $1`, [user]),
      ).toBe('23503');
    });
  });

  describe('refresh tokens', () => {
    const familyId = 'token-family-0123456789';
    const tokenId = (n: number) => `token-${n}`.padEnd(43, 'x');
    let user: string;

    beforeAll(async () => {
      user = await newUser('PLATFORM_ADMIN', null);
      await newFamily(user, familyId, 'token-session-0123456789', 1, T_1D);
    });

    const insert = (
      id: string,
      expires = T_1H,
      family = familyId,
      claims: string | null = null,
    ) =>
      sqlstate(
        client,
        `INSERT INTO auth_refresh_tokens (id, family_id, claims, created_at, expires_at)
         VALUES ($1, $2, $3::jsonb, $4, $5)`,
        [id, family, claims, T0, expires],
      );

    it('stores only digest-shaped ids, valid claims, and consistent expiry', async () => {
      expect(await insert(tokenId(1))).toBe('ok');
      expect(await insert(tokenId(1))).toBe('23505');
      expect(await insert('has space in id padded padded')).toBe('23514');
      expect(await insert('short')).toBe('23514');
      expect(await insert(tokenId(2), T0)).toBe('23514');
      expect(await insert(tokenId(3), T_1D)).toBe('ok'); // equals the family expiry
      expect(await insert(tokenId(4), '2026-01-02T00:00:01.000Z')).toBe('23000');
      expect(await insert(tokenId(5), T_1H, familyId, '{"sid":"x"}')).toBe('ok');
      expect(await insert(tokenId(6), T_1H, familyId, '[1]')).toBe('23514');
      expect(await insert(tokenId(7), T_1H, 'unknown-family-0123456789')).toBe('23503');
    });

    it('has no user ownership or family expiry column to disagree with the family', async () => {
      const { rows } = await client.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'auth_refresh_tokens'`,
      );
      expect(rows.map((r) => r.column_name).sort()).toEqual([
        'claims',
        'created_at',
        'expires_at',
        'family_id',
        'id',
        'used_at',
      ]);
    });

    it('accepts a token saved for a revoked family but never an in-place edit', async () => {
      const revokedUser = await newUser('PLATFORM_ADMIN', null);
      await newFamily(revokedUser, 'rev-fam-0123456789abcdef', 'rev-sid-0123456789abcdef');
      await client.query(
        `UPDATE auth_session_families SET revoked_at = now(), revoke_reason = 'UNSPECIFIED' WHERE id = 'rev-fam-0123456789abcdef'`,
      );
      expect(await insert(tokenId(20), T_1H, 'rev-fam-0123456789abcdef')).toBe('ok');
      for (const edit of [
        `UPDATE auth_refresh_tokens SET expires_at = expires_at + interval '1 minute'`,
        `UPDATE auth_refresh_tokens SET claims = '{}'::jsonb`,
        `UPDATE auth_refresh_tokens SET family_id = '${familyId}'`,
      ]) {
        expect(await sqlstate(client, `${edit} WHERE id = $1`, [tokenId(20)]), edit).toBe('23000');
      }
    });

    it('supports an atomic compare-and-set consumption with write-once used_at', async () => {
      const id = tokenId(30);
      expect(await insert(id)).toBe('ok');
      const clients = await Promise.all(
        Array.from({ length: 8 }, async () => {
          const c = await db.owner();
          return c;
        }),
      );
      try {
        const results = await Promise.all(
          clients.map((c, i) =>
            c.query(
              `UPDATE auth_refresh_tokens SET used_at = $2 WHERE id = $1 AND used_at IS NULL`,
              [id, new Date(Date.parse(T0) + 1000 + i)],
            ),
          ),
        );
        expect(results.filter((r) => r.rowCount === 1)).toHaveLength(1);
      } finally {
        await Promise.all(clients.map((c) => c.end()));
      }
      expect(
        await sqlstate(client, `UPDATE auth_refresh_tokens SET used_at = $2 WHERE id = $1`, [id, T_1H]),
      ).toBe('23000');
      expect(
        await sqlstate(client, `UPDATE auth_refresh_tokens SET used_at = $2 WHERE id = $1`, [tokenId(1), '2025-12-31T00:00:00.000Z']),
      ).toBe('23514');
    });
  });

  describe('session invalidation races', () => {
    it('a version bump committed first rejects a concurrent family insert', async () => {
      const uni = await newUniversity();
      const user = await newUser('STUDENT', uni);
      const bumper = await db.owner();
      const creator = await db.owner();
      try {
        await bumper.query('BEGIN');
        await bumper.query(
          `UPDATE users SET session_version = session_version + 1 WHERE id = $1`,
          [user],
        );
        const pending = sqlstate(
          creator,
          `INSERT INTO auth_session_families (id, user_id, session_id, session_version, created_at, expires_at)
           VALUES ('race-fam-aaaaaaaaaaaaaaaa', $1, 'race-sid-aaaaaaaaaaaaaaaa', 1, $2, $3)`,
          [user, T0, T_1D],
        );
        await new Promise((resolve) => setTimeout(resolve, 200));
        await bumper.query('COMMIT');
        expect(await pending).toBe('23000');
      } finally {
        await bumper.end();
        await creator.end();
      }
    });

    it('a family inserted first is made obsolete by the bump that waits for it', async () => {
      const uni = await newUniversity();
      const user = await newUser('STUDENT', uni);
      const creator = await db.owner();
      const bumper = await db.owner();
      try {
        await creator.query('BEGIN');
        await creator.query(
          `INSERT INTO auth_session_families (id, user_id, session_id, session_version, created_at, expires_at)
           VALUES ('race-fam-bbbbbbbbbbbbbbbb', $1, 'race-sid-bbbbbbbbbbbbbbbb', 1, $2, $3)`,
          [user, T0, T_1D],
        );
        const bump = bumper.query(
          `UPDATE users SET session_version = session_version + 1 WHERE id = $1`,
          [user],
        );
        const early = await Promise.race([
          bump.then(() => 'finished'),
          new Promise((resolve) => setTimeout(() => resolve('waiting'), 200)),
        ]);
        expect(early).toBe('waiting');
        await creator.query('COMMIT');
        await bump;
      } finally {
        await creator.end();
        await bumper.end();
      }
      const { rows } = await client.query(
        `SELECT f.session_version AS family_version, u.session_version AS user_version
           FROM auth_session_families f JOIN users u ON u.id = f.user_id
          WHERE f.id = 'race-fam-bbbbbbbbbbbbbbbb'`,
      );
      expect(rows[0]).toEqual({ family_version: 1, user_version: 2 });
    });

    it('a conditional token consumption that checks family validity cannot succeed after revocation or a version bump', async () => {
      const uni = await newUniversity();
      const user = await newUser('STUDENT', uni);
      await newFamily(user, 'cas-fam-0123456789abcdef', 'cas-sid-0123456789abcdef', 1);
      const consume = (id: string) =>
        client.query(
          `UPDATE auth_refresh_tokens t SET used_at = $2
             FROM auth_session_families f JOIN users u ON u.id = f.user_id
            WHERE t.id = $1 AND t.used_at IS NULL AND f.id = t.family_id
              AND f.revoked_at IS NULL AND f.session_version = u.session_version
              AND u.is_active`,
          [id, T_1H],
        );
      const save = (id: string) =>
        client.query(
          `INSERT INTO auth_refresh_tokens (id, family_id, created_at, expires_at)
           VALUES ($1, 'cas-fam-0123456789abcdef', $2, $3)`,
          [id, T0, T_1H],
        );
      await save('cas-token-1'.padEnd(43, 'x'));
      await save('cas-token-2'.padEnd(43, 'x'));
      expect((await consume('cas-token-1'.padEnd(43, 'x'))).rowCount).toBe(1);
      await client.query(
        `UPDATE users SET session_version = session_version + 1 WHERE id = $1`,
        [user],
      );
      expect((await consume('cas-token-2'.padEnd(43, 'x'))).rowCount).toBe(0);
    });
  });

  describe('grants and row level security', () => {
    it('enables RLS without policies and without FORCE on every auth table', async () => {
      const admin = await db.admin();
      try {
        const { rows } = await admin.query(
          `SELECT c.relname, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
                  (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
             FROM pg_class c
            WHERE c.oid = ANY(SELECT to_regclass('public.' || t) FROM unnest($1::text[]) t)
            ORDER BY c.relname`,
          [AUTH_TABLES],
        );
        expect(rows).toHaveLength(4);
        for (const row of rows) {
          expect(row, row.relname).toMatchObject({
            enabled: true,
            forced: false,
            policies: 0,
          });
        }
      } finally {
        await admin.end();
      }
    });

    it('leaves privileges only to the owner, with no column-level grants', async () => {
      const admin = await db.admin();
      try {
        for (const table of AUTH_TABLES) {
          const { rows } = await admin.query<{ grantee: string }>(
            `SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee
               FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
               LEFT JOIN pg_roles r ON r.oid = a.grantee
              WHERE c.oid = to_regclass($1)`,
            [`public.${table}`],
          );
          expect(
            rows.filter((r) => r.grantee !== 'gpmp_test_owner'),
            table,
          ).toEqual([]);
          const columns = await admin.query(
            `SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass($1) AND attacl IS NOT NULL`,
            [`public.${table}`],
          );
          expect(columns.rowCount, table).toBe(0);
        }
      } finally {
        await admin.end();
      }
    });

    it('denies every API role read, write, and trigger-function execution', async () => {
      for (const role of API_ROLES) {
        for (const table of AUTH_TABLES) {
          expect(await canAs(db, role, `SELECT 1 FROM ${table} LIMIT 1`), `${role} ${table}`).toBe('42501');
          expect(await canAs(db, role, `DELETE FROM ${table}`), `${role} ${table}`).toBe('42501');
        }
        expect(
          await canAs(db, role, `INSERT INTO universities (code, name, updated_at) VALUES ('x1', 'X', now())`),
        ).toBe('42501');
        expect(await canAs(db, role, `SELECT public.users_guard_update()`)).toBe('42501');
      }
    });

    it('does not weaken the catalog table protections', async () => {
      for (const role of ['anon', 'authenticated']) {
        expect(await canAs(db, role, 'SELECT 1 FROM workflow_component_definitions')).toBe('42501');
      }
      const admin = await db.admin();
      try {
        const { rows } = await admin.query(
          `SELECT relrowsecurity AS enabled FROM pg_class WHERE oid = to_regclass('public.workflow_component_definitions')`,
        );
        expect(rows[0].enabled).toBe(true);
      } finally {
        await admin.end();
      }
      expect(await canAs(db, 'service_role', 'SELECT 1 FROM workflow_component_definitions')).toBe('ok');
    });
  });
});

describe('migration 3 paths', () => {
  it('upgrades a complete Milestone 1 schema without touching catalog data', async () => {
    const db = await createTestDatabase();
    try {
      await replayMigrations(db, [MIGRATION_1, MIGRATION_2]);
      const owner = await db.owner();
      try {
        await owner.query(
          `INSERT INTO workflow_component_definitions (key, version, display_name, settings_schema, is_active, updated_at)
           VALUES ('TOPIC_REGISTRATION', 1, 'Topic registration', '{"type":"object"}', true, now())`,
        );
        const before = await owner.query(
          `SELECT * FROM workflow_component_definitions`,
        );
        await replayMigrations(db, [MIGRATION_3]);
        const after = await owner.query(
          `SELECT * FROM workflow_component_definitions`,
        );
        expect(after.rows).toEqual(before.rows);
        // The catalog trigger and constraints still apply.
        expect(
          await sqlstate(
            owner,
            `UPDATE workflow_component_definitions SET version = 2`,
          ),
        ).toBe('23000');
      } finally {
        await owner.end();
      }
    } finally {
      await db.drop();
    }
  });

  it('is not idempotent: a second replay fails cleanly instead of altering objects', async () => {
    const db = await createTestDatabase();
    try {
      await replayMigrations(db, [MIGRATION_1, MIGRATION_2, MIGRATION_3]);
      await expect(replayMigrations(db, [MIGRATION_3])).rejects.toThrow(
        /already exists/,
      );
    } finally {
      await db.drop();
    }
  });

  it('matches schema.prisma exactly (no drift) after prisma migrate deploy', async () => {
    const db = await createTestDatabase();
    try {
      const deploy = runPrisma(db, ['migrate', 'deploy']);
      expect(deploy.status, deploy.output).toBe(0);
      const drift = runPrisma(db, [
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ]);
      expect(drift.status, drift.output).toBe(0);
    } finally {
      await db.drop();
    }
  });
});
