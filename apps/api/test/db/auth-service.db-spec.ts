import { createHash, randomBytes } from 'node:crypto';
import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthenticationStorage, JwtSigner } from '@nestjs/authentication';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type pg from 'pg';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { configureApp } from '../../src/app.setup.js';
import { AUTH_CLOCK } from '../../src/auth/auth.constants.js';
import {
  SessionNotCreatableError,
  RefreshTokenRecordError,
} from '../../src/auth/auth-errors.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { PrismaRefreshTokenStore } from '../../src/auth/refresh-token.store.js';
import { AuthRepository } from '../../src/auth/auth.repository.js';
import { withNewSession } from '../../src/auth/session-issuance.js';
import { AuthConfigError } from '../../src/config/auth-config.js';
import { DatabaseService } from '../../src/database/database.service.js';
import {
  configureAuthEnvironment,
  createAuthDatabase,
  seedUniversity,
  seedUser,
  TestClock,
} from './auth-test-kit.js';
import type { TestDatabase } from './harness.js';

type TestApp = INestApplication<App>;

interface LoginBody {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  user: Record<string, unknown>;
}

const MINUTE = 60_000;
const NEW_PASSWORD = 'violet lanterns drift slowly home';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('authentication service (isolated app, disposable PostgreSQL)', () => {
  let db: TestDatabase;
  let sql: pg.Client;
  let env: ReturnType<typeof configureAuthEnvironment>;
  const clock = new TestClock();
  const apps: TestApp[] = [];

  const createApp = async (
    customise?: (builder: ReturnType<typeof Test.createTestingModule>) => void,
  ): Promise<TestApp> => {
    const builder = Test.createTestingModule({ imports: [AuthModule] })
      .overrideProvider(AUTH_CLOCK)
      .useValue(clock.now);
    customise?.(builder);
    const moduleRef = await builder.compile();
    const app = moduleRef.createNestApplication<TestApp>();
    configureApp(app);
    await app.init();
    apps.push(app);
    return app;
  };

  // Four applications = four independent connection pools, so races are real.
  let a: TestApp;
  let b: TestApp;
  let c: TestApp;
  let d: TestApp;

  beforeAll(async () => {
    db = await createAuthDatabase();
    env = configureAuthEnvironment(db);
    sql = await db.owner();
    [a, b, c, d] = await Promise.all([
      createApp(),
      createApp(),
      createApp(),
      createApp(),
    ]);
  }, 120_000);

  afterEach(() => {
    // Tests move the clock to exercise expiry; every test starts at real time.
    clock.set(Date.now());
  });

  afterAll(async () => {
    await Promise.all(apps.map((app) => app.close()));
    await sql.end();
    env.restore();
    await db.drop();
  });

  const api = (
    app: TestApp,
    method: 'get' | 'post',
    path: string,
    token?: string,
  ) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const login = (app: TestApp, email: string, password: string) =>
    api(app, 'post', '/auth/login').send({ email, password });
  const refresh = (app: TestApp, refreshToken: string) =>
    api(app, 'post', '/auth/refresh').send({ refreshToken });
  const me = (app: TestApp, token: string) =>
    api(app, 'get', '/auth/me', token);

  const newStudent = async (options: { universityId?: string } = {}) => {
    const universityId = options.universityId ?? (await seedUniversity(sql));
    const user = await seedUser(sql, { role: 'STUDENT', universityId });
    return { ...user, universityId };
  };
  const signIn = async (
    app: TestApp,
    user: { email: string; password: string },
  ) => {
    const res = await login(app, user.email, user.password);
    expect(res.status).toBe(200);
    return res.body as LoginBody;
  };
  const userRow = async (id: string) =>
    (
      await sql.query<{
        failed: number;
        version: number;
        locked_ms: number | null;
        first_ms: number | null;
        must_change: boolean;
        hash: string;
      }>(
        `SELECT failed_login_attempts AS failed, session_version AS version,
                extract(epoch from locked_until)*1000 AS locked_ms,
                extract(epoch from first_failed_login_at)*1000 AS first_ms,
                must_change_password AS must_change, password_hash AS hash
           FROM users WHERE id = $1`,
        [id],
      )
    ).rows[0];
  const familyOf = async (accessToken: string) => {
    const sid = claimsOf(accessToken).sid as string;
    return (
      await sql.query<{
        id: string;
        revoke_reason: string | null;
        revoked: boolean;
        version: number;
        ttl_ms: number;
      }>(
        `SELECT id, revoke_reason, revoked_at IS NOT NULL AS revoked, session_version AS version,
                extract(epoch from (expires_at - created_at))*1000 AS ttl_ms
           FROM auth_session_families WHERE session_id = $1`,
        [sid],
      )
    ).rows[0];
  };
  const claimsOf = (jwt: string): Record<string, unknown> =>
    JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
  const digest = (token: string) =>
    createHash('sha256').update(token).digest('base64url');
  const signer = (
    overrides: Partial<ConstructorParameters<typeof JwtSigner>[0]> = {},
  ) =>
    new JwtSigner({
      key: env.secret,
      alg: 'HS256',
      issuer: env.issuer,
      audience: env.audience,
      ttl: '15m',
      ...overrides,
    });

  describe('wiring and configuration', () => {
    it('registers the persistent store as the only refresh-token store', () => {
      const storage = a.get(AuthenticationStorage);
      expect(storage.refreshTokens).toBeInstanceOf(PrismaRefreshTokenStore);
    });

    it('fails closed at startup when authentication configuration is missing', async () => {
      const saved = process.env.AUTH_JWT_SECRET;
      delete process.env.AUTH_JWT_SECRET;
      try {
        const attempt = Test.createTestingModule({
          imports: [AuthModule],
        }).compile();
        await expect(attempt).rejects.toBeInstanceOf(AuthConfigError);
      } finally {
        process.env.AUTH_JWT_SECRET = saved;
      }
    });

    it('fails closed (503, generic, no details logged) when the database is unavailable', async () => {
      const failing = {
        getClient: () => {
          throw Object.assign(
            new Error(
              'connect ECONNREFUSED postgres://svc:hunter2@db.internal/x',
            ),
            {
              code: 'ECONNREFUSED',
            },
          );
        },
        onModuleDestroy: async () => undefined,
      };
      const writes: string[] = [];
      const spies = [process.stdout, process.stderr].map((stream) =>
        vi.spyOn(stream, 'write').mockImplementation(((
          chunk: string | Uint8Array,
        ) => {
          writes.push(String(chunk));
          return true;
        }) as typeof process.stdout.write),
      );
      try {
        const down = await createApp((builder) =>
          builder.overrideProvider(DatabaseService).useValue(failing),
        );
        const user = await newStudent();
        const loginRes = await login(down, user.email, user.password);
        expect(loginRes.status).toBe(503);
        expect(loginRes.headers['cache-control']).toBe('no-store');
        expect(JSON.stringify(loginRes.body)).not.toMatch(
          /hunter2|ECONNREFUSED|postgres:/,
        );

        const token = signer().sign({
          sub: user.id,
          sid: randomBytes(16).toString('base64url'),
          sv: 1,
        });
        expect((await me(down, token)).status).toBe(503);
        expect(
          (await refresh(down, randomBytes(32).toString('base64url'))).status,
        ).toBe(503);
        expect(writes.join('')).not.toMatch(/hunter2|postgres:\/\//);
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }
    });
  });

  describe('login', () => {
    it('issues tokens and a sanitized identity; persists only digests', async () => {
      const user = await newStudent();
      const res = await login(
        a,
        `  ${user.email.toUpperCase()} `,
        user.password,
      );
      expect(res.status).toBe(200);
      const body = res.body as LoginBody;
      expect(body.tokenType).toBe('Bearer');
      expect(body.expiresIn).toBe(900);
      expect(Object.keys(body.user).sort()).toEqual([
        'email',
        'fullName',
        'id',
        'mustChangePassword',
        'role',
        'universityId',
      ]);
      expect(body.user).toMatchObject({
        id: user.id,
        email: user.email,
        role: 'STUDENT',
        universityId: user.universityId,
        mustChangePassword: false,
      });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(JSON.stringify(body)).not.toMatch(
        /scrypt|password_hash|passwordHash/,
      );

      const claims = claimsOf(body.accessToken);
      expect(Object.keys(claims).sort()).toEqual(
        ['aud', 'exp', 'iat', 'iss', 'jti', 'sid', 'sub', 'sv'].sort(),
      );
      expect(claims).toMatchObject({
        sub: user.id,
        sv: 1,
        iss: env.issuer,
        aud: env.audience,
      });

      const stored = await sql.query<{
        id: string;
        claims: Record<string, unknown>;
      }>(
        `SELECT t.id, t.claims FROM auth_refresh_tokens t
           JOIN auth_session_families f ON f.id = t.family_id WHERE f.user_id = $1`,
        [user.id],
      );
      expect(stored.rows).toHaveLength(1);
      expect(stored.rows[0].id).toBe(digest(body.refreshToken));
      expect(stored.rows[0].id).not.toBe(body.refreshToken);
      expect(stored.rows[0].claims).toMatchObject({ sid: claims.sid, sv: 1 });
    });

    it('keeps session, refresh and family lifetimes inside the schema invariants', async () => {
      const user = await newStudent();
      const { accessToken, refreshToken } = await signIn(a, user);
      const family = await familyOf(accessToken);
      const ttl = Number(family.ttl_ms);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(7 * 24 * 60 * MINUTE);
      const token = (
        await sql.query<{ life_ms: number; within_family: boolean }>(
          `SELECT extract(epoch from (t.expires_at - t.created_at))*1000 AS life_ms,
                  t.expires_at <= f.expires_at AS within_family
             FROM auth_refresh_tokens t JOIN auth_session_families f ON f.id = t.family_id
            WHERE t.id = $1`,
          [digest(refreshToken)],
        )
      ).rows[0];
      expect(Number(token.life_ms)).toBe(24 * 60 * MINUTE);
      expect(token.within_family).toBe(true);
    });

    it('returns the same generic 401 for every kind of failure', async () => {
      const user = await newStudent();
      const inactive = await seedUser(sql, {
        universityId: user.universityId,
        isActive: false,
      });
      const inactiveUniversity = await seedUniversity(sql, { isActive: false });
      const orphan = await seedUser(sql, { universityId: inactiveUniversity });
      const attempts = [
        login(a, 'nobody@gpmp.test', 'some password value'),
        login(a, user.email, 'a wrong password value'),
        login(a, inactive.email, inactive.password),
        login(a, orphan.email, orphan.password),
      ];
      const results = await Promise.all(attempts);
      for (const res of results) {
        expect(res.status).toBe(401);
        expect(res.headers['cache-control']).toBe('no-store');
      }
      const stable = (body: Record<string, unknown>) =>
        JSON.stringify({ ...body, timestamp: undefined });
      expect(new Set(results.map((res) => stable(res.body))).size).toBe(1);
    });

    it('rejects malformed bodies with 400, no-store and without echoing the password', async () => {
      const res = await api(a, 'post', '/auth/login').send({
        email: 'x',
        password: '',
        role: 'PLATFORM_ADMIN',
      });
      expect(res.status).toBe(400);
      expect(res.headers['cache-control']).toBe('no-store');
      const malformed = await api(a, 'post', '/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email": "a@b.test", "password": "hunter2-secret"');
      expect(malformed.status).toBe(400);
      expect(malformed.headers['cache-control']).toBe('no-store');
      expect(JSON.stringify(malformed.body)).not.toContain('hunter2-secret');
    });

    it('preserves must_change_password in the sanitized identity', async () => {
      const universityId = await seedUniversity(sql);
      const user = await seedUser(sql, {
        universityId,
        mustChangePassword: true,
      });
      const body = await signIn(a, user);
      expect(body.user.mustChangePassword).toBe(true);
      expect((await me(a, body.accessToken)).body.mustChangePassword).toBe(
        true,
      );
    });
  });

  describe('lockout (5 failures in 15 minutes, 15 minute lock)', () => {
    it('counts failures, locks at five, and does not extend an active lock', async () => {
      const user = await newStudent();
      const lockStart = clock.now().getTime();
      for (let i = 0; i < 4; i += 1) {
        expect(
          (await login(a, user.email, 'wrong password attempt')).status,
        ).toBe(401);
      }
      expect((await userRow(user.id)).failed).toBe(4);
      expect((await userRow(user.id)).locked_ms).toBeNull();

      expect(
        (await login(a, user.email, 'wrong password attempt')).status,
      ).toBe(401);
      const locked = await userRow(user.id);
      expect(locked.failed).toBe(5);
      // Independent of the database session time zone: the stored instant is exact.
      expect(Math.round(Number(locked.locked_ms))).toBe(
        lockStart + 15 * MINUTE,
      );

      clock.advance(5 * MINUTE);
      expect((await login(a, user.email, user.password)).status).toBe(401);
      expect(
        (await login(a, user.email, 'wrong password attempt')).status,
      ).toBe(401);
      const during = await userRow(user.id);
      expect(during.failed).toBe(5);
      expect(Math.round(Number(during.locked_ms))).toBe(
        lockStart + 15 * MINUTE,
      );

      clock.advance(10 * MINUTE + 1_000);
      const after = await login(a, user.email, user.password);
      expect(after.status).toBe(200);
      const reset = await userRow(user.id);
      expect(reset).toMatchObject({
        failed: 0,
        locked_ms: null,
        first_ms: null,
      });
    });

    it('resets the counter on success and restarts the window after 15 minutes', async () => {
      const user = await newStudent();
      for (let i = 0; i < 3; i += 1)
        await login(a, user.email, 'wrong password attempt');
      expect((await userRow(user.id)).failed).toBe(3);
      await signIn(a, user);
      expect((await userRow(user.id)).failed).toBe(0);

      for (let i = 0; i < 3; i += 1)
        await login(a, user.email, 'wrong password attempt');
      clock.advance(16 * MINUTE);
      for (let i = 0; i < 3; i += 1)
        await login(a, user.email, 'wrong password attempt');
      const row = await userRow(user.id);
      expect(row.failed).toBe(3);
      expect(row.locked_ms).toBeNull();
      expect(Math.round(Number(row.first_ms))).toBe(clock.now().getTime());
    });

    it('counts concurrent failures exactly once each and locks once', async () => {
      const user = await newStudent();
      const lockedAt = clock.now().getTime();
      const apps = [a, b, c, d];
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          login(apps[i % 4], user.email, 'wrong password attempt'),
        ),
      );
      expect(results.every((res) => res.status === 401)).toBe(true);
      const row = await userRow(user.id);
      expect(row.failed).toBe(5);
      expect(Math.round(Number(row.locked_ms))).toBe(lockedAt + 15 * MINUTE);
    });

    it('keeps the counter consistent when failures race a successful login', async () => {
      const user = await newStudent();
      const apps = [a, b, c, d];
      const results = await Promise.all([
        ...Array.from({ length: 4 }, (_, i) =>
          login(apps[i], user.email, 'wrong password attempt'),
        ),
        login(apps[0], user.email, user.password),
      ]);
      expect(results.slice(0, 4).every((res) => res.status === 401)).toBe(true);
      expect(results[4].status).toBe(200);
      const row = await userRow(user.id);
      expect(row.failed).toBeGreaterThanOrEqual(0);
      expect(row.failed).toBeLessThanOrEqual(4);
      expect(row.locked_ms).toBeNull();
    });
  });

  describe('JWT access validation', () => {
    it('accepts a valid token and takes role and tenant from the database only', async () => {
      const user = await newStudent();
      const { accessToken } = await signIn(a, user);
      const ok = await me(a, accessToken);
      expect(ok.status).toBe(200);
      expect(ok.headers['cache-control']).toBe('no-store');
      expect(Object.keys(ok.body).sort()).toEqual([
        'email',
        'fullName',
        'id',
        'mustChangePassword',
        'role',
        'universityId',
      ]);

      const claims = claimsOf(accessToken);
      const forged = signer().sign({
        sub: user.id,
        sid: claims.sid,
        sv: claims.sv,
        role: 'PLATFORM_ADMIN',
        university_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      });
      const res = await me(a, forged);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        role: 'STUDENT',
        universityId: user.universityId,
      });
    });

    it('rejects missing, malformed, expired, tampered, mis-signed and mis-addressed tokens', async () => {
      const user = await newStudent();
      const { accessToken } = await signIn(a, user);
      const claims = claimsOf(accessToken);
      const base = { sub: user.id, sid: claims.sid, sv: claims.sv };
      const [header, , signature] = accessToken.split('.');
      const swapped = Buffer.from(
        JSON.stringify({
          ...claims,
          sub: '00000000-0000-4000-8000-000000000000',
        }),
      ).toString('base64url');
      const none = [
        Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url'),
        Buffer.from(JSON.stringify(base)).toString('base64url'),
        '',
      ].join('.');
      const otherKey = signer({ key: randomBytes(48).toString('base64url') });
      const past = signer({ now: () => Date.now() - 2 * 60 * MINUTE });
      const bad: Record<string, string | undefined> = {
        none: undefined,
        garbage: 'not-a-jwt',
        expired: past.sign(base),
        tamperedPayload: `${header}.${swapped}.${signature}`,
        wrongKey: otherKey.sign(base),
        wrongIssuer: signer({ issuer: 'https://evil.invalid' }).sign(base),
        wrongAudience: signer({ audience: 'other-api' }).sign(base),
        algNone: none,
      };
      for (const [name, token] of Object.entries(bad)) {
        const res = await me(a, token ?? '');
        expect(res.status, name).toBe(401);
        expect(res.headers['cache-control'], name).toBe('no-store');
      }
      expect((await api(a, 'get', '/auth/me')).status).toBe(401);
    });

    it('rejects tokens whose sid, sv or sub do not match the session', async () => {
      const owner = await newStudent();
      const other = await newStudent();
      const { accessToken } = await signIn(a, owner);
      const claims = claimsOf(accessToken);
      const cases: Record<string, Record<string, unknown>> = {
        wrongSubject: { sub: other.id, sid: claims.sid, sv: claims.sv },
        wrongVersion: { sub: owner.id, sid: claims.sid, sv: 2 },
        stringVersion: { sub: owner.id, sid: claims.sid, sv: '1' },
        zeroVersion: { sub: owner.id, sid: claims.sid, sv: 0 },
        unknownSession: {
          sub: owner.id,
          sid: randomBytes(16).toString('base64url'),
          sv: 1,
        },
        malformedSession: { sub: owner.id, sid: '../etc', sv: 1 },
        missingSession: { sub: owner.id, sv: 1 },
        malformedSubject: { sub: 'not-a-uuid', sid: claims.sid, sv: 1 },
      };
      for (const [name, payload] of Object.entries(cases)) {
        expect((await me(a, signer().sign(payload))).status, name).toBe(401);
      }
    });

    it('rejects an access token once its user or university is deactivated, or the family expired', async () => {
      const user = await newStudent();
      const { accessToken } = await signIn(a, user);
      expect((await me(a, accessToken)).status).toBe(200);
      await sql.query(
        `UPDATE universities SET is_active = false WHERE id = $1`,
        [user.universityId],
      );
      expect((await me(a, accessToken)).status).toBe(401);
      await sql.query(
        `UPDATE universities SET is_active = true WHERE id = $1`,
        [user.universityId],
      );

      const second = await newStudent();
      const session = await signIn(a, second);
      await sql.query(
        `UPDATE users SET is_active = false, session_version = session_version + 1 WHERE id = $1`,
        [second.id],
      );
      expect((await me(a, session.accessToken)).status).toBe(401);

      const third = await newStudent();
      const expiring = await signIn(a, third);
      clock.advance(7 * 24 * 60 * MINUTE + MINUTE);
      expect((await me(a, expiring.accessToken)).status).toBe(401);
    });
  });

  describe('refresh rotation', () => {
    it('rotates the token, returns a working pair and retains used-token evidence', async () => {
      const user = await newStudent();
      const first = await signIn(a, user);
      const res = await refresh(b, first.refreshToken);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(Object.keys(res.body).sort()).toEqual([
        'accessToken',
        'expiresIn',
        'refreshToken',
        'tokenType',
      ]);
      expect(res.body.refreshToken).not.toBe(first.refreshToken);
      expect((await me(c, res.body.accessToken)).status).toBe(200);
      expect(claimsOf(res.body.accessToken)).toMatchObject({
        sid: claimsOf(first.accessToken).sid,
        sv: 1,
      });

      const rows = await sql.query<{ id: string; used: boolean }>(
        `SELECT t.id, t.used_at IS NOT NULL AS used FROM auth_refresh_tokens t
           JOIN auth_session_families f ON f.id = t.family_id WHERE f.user_id = $1
          ORDER BY t.created_at`,
        [user.id],
      );
      expect(rows.rows).toEqual([
        { id: digest(first.refreshToken), used: true },
        { id: digest(res.body.refreshToken), used: false },
      ]);
    });

    it('treats reuse as theft: 401, the whole family is revoked (reason stays UNSPECIFIED, no reuse is asserted)', async () => {
      const user = await newStudent();
      const first = await signIn(a, user);
      const second = (await refresh(a, first.refreshToken)).body as LoginBody;
      const reuse = await refresh(b, first.refreshToken);
      expect(reuse.status).toBe(401);
      expect((await refresh(b, second.refreshToken)).status).toBe(401);
      expect((await me(b, second.accessToken)).status).toBe(401);
      const family = await familyOf(first.accessToken);
      expect(family).toMatchObject({
        revoked: true,
        revoke_reason: 'UNSPECIFIED',
      });
    });

    it('fails closed for unknown, malformed and missing refresh tokens', async () => {
      for (const token of [
        randomBytes(32).toString('base64url'),
        'x'.repeat(40),
        'short',
      ]) {
        const res = await refresh(a, token);
        expect([400, 401]).toContain(res.status);
        expect(res.headers['cache-control']).toBe('no-store');
      }
      expect((await api(a, 'post', '/auth/refresh').send({})).status).toBe(400);
    });

    it('allows only one of several concurrent refreshes of the same token', async () => {
      for (let round = 0; round < 3; round += 1) {
        const user = await newStudent();
        const first = await signIn(a, user);
        const apps = [a, b, c, d];
        const results = await Promise.all(
          Array.from({ length: 8 }, (_, i) =>
            refresh(apps[i % 4], first.refreshToken),
          ),
        );
        const winners = results.filter((res) => res.status === 200);
        expect(winners.length).toBeLessThanOrEqual(1);
        expect(
          results
            .filter((res) => res.status !== 200)
            .every((res) => res.status === 401),
        ).toBe(true);
        // A lost race is indistinguishable from theft: nothing stays usable.
        const family = await familyOf(first.accessToken);
        expect(family.revoked).toBe(true);
        for (const winner of winners) {
          expect((await refresh(d, winner.body.refreshToken)).status).toBe(401);
        }
      }
    });
  });

  describe('logout, logout-all and password change', () => {
    it('logout is idempotent and revokes the session family', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const out = await api(a, 'post', '/auth/logout').send({
        refreshToken: session.refreshToken,
      });
      expect(out.status).toBe(204);
      expect(out.headers['cache-control']).toBe('no-store');
      expect(
        (
          await api(b, 'post', '/auth/logout').send({
            refreshToken: session.refreshToken,
          })
        ).status,
      ).toBe(204);
      expect(
        (
          await api(b, 'post', '/auth/logout').send({
            refreshToken: randomBytes(32).toString('base64url'),
          })
        ).status,
      ).toBe(204);
      expect(await familyOf(session.accessToken)).toMatchObject({
        revoked: true,
        revoke_reason: 'LOGOUT',
      });
      expect((await refresh(c, session.refreshToken)).status).toBe(401);
      expect((await me(c, session.accessToken)).status).toBe(401);
    });

    it('logout-all raises the version, ends every session and leaves other users untouched', async () => {
      const user = await newStudent();
      const bystander = await newStudent();
      const one = await signIn(a, user);
      const two = await signIn(b, user);
      const other = await signIn(c, bystander);
      expect((await api(a, 'post', '/auth/logout-all')).status).toBe(401);
      const res = await api(a, 'post', '/auth/logout-all', one.accessToken);
      expect(res.status).toBe(204);
      expect(res.headers['cache-control']).toBe('no-store');
      expect((await userRow(user.id)).version).toBe(2);
      for (const session of [one, two]) {
        expect((await me(d, session.accessToken)).status).toBe(401);
        expect((await refresh(d, session.refreshToken)).status).toBe(401);
      }
      expect((await me(d, other.accessToken)).status).toBe(200);
      const fresh = await signIn(d, user);
      expect(claimsOf(fresh.accessToken).sv).toBe(2);
      expect((await me(d, fresh.accessToken)).status).toBe(200);
    });

    it('changes the password atomically and invalidates every session', async () => {
      const user = await newStudent();
      const universityId = user.universityId;
      const flagged = await seedUser(sql, {
        universityId,
        mustChangePassword: true,
      });
      const session = await signIn(a, flagged);
      const other = await signIn(b, flagged);

      const res = await api(
        c,
        'post',
        '/auth/change-password',
        session.accessToken,
      ).send({
        currentPassword: flagged.password,
        newPassword: NEW_PASSWORD,
      });
      expect(res.status).toBe(204);
      expect(res.headers['cache-control']).toBe('no-store');
      const row = await userRow(flagged.id);
      expect(row.version).toBe(2);
      expect(row.must_change).toBe(false);
      expect(row.hash).toMatch(/ln=17,r=8,p=1/);
      expect(row.hash).not.toContain(NEW_PASSWORD);
      expect(await familyOf(session.accessToken)).toMatchObject({
        revoked: true,
        revoke_reason: 'PASSWORD_CHANGE',
      });
      for (const s of [session, other]) {
        expect((await me(d, s.accessToken)).status).toBe(401);
        expect((await refresh(d, s.refreshToken)).status).toBe(401);
      }
      expect((await login(d, flagged.email, flagged.password)).status).toBe(
        401,
      );
      const fresh = await login(d, flagged.email, NEW_PASSWORD);
      expect(fresh.status).toBe(200);
      expect(fresh.body.user.mustChangePassword).toBe(false);
    });

    it('requires authentication, the current password and the new-password policy', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const send = (body: Record<string, unknown>) =>
        api(a, 'post', '/auth/change-password', session.accessToken).send(body);

      expect(
        (
          await api(a, 'post', '/auth/change-password').send({
            currentPassword: 'x',
            newPassword: NEW_PASSWORD,
          })
        ).status,
      ).toBe(401);

      const wrong = await send({
        currentPassword: 'definitely not it',
        newPassword: NEW_PASSWORD,
      });
      expect(wrong.status).toBe(403);
      expect((await userRow(user.id)).failed).toBe(1);

      for (const [newPassword, rule] of [
        ['too short', 'minLength'],
        ['password password password', 'commonPassword'],
        [user.password, 'sameAsCurrent'],
      ] as const) {
        const res = await send({ currentPassword: user.password, newPassword });
        expect(res.status, newPassword).toBe(400);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(JSON.stringify(res.body)).toContain(rule);
        expect(JSON.stringify(res.body)).not.toContain(newPassword);
      }
      expect((await userRow(user.id)).version).toBe(1);
      expect((await me(a, session.accessToken)).status).toBe(200);
    });

    it('rejects a password change from a session that is no longer current', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      await sql.query(
        `UPDATE users SET session_version = session_version + 1 WHERE id = $1`,
        [user.id],
      );
      const res = await api(
        a,
        'post',
        '/auth/change-password',
        session.accessToken,
      ).send({
        currentPassword: user.password,
        newPassword: NEW_PASSWORD,
      });
      expect(res.status).toBe(401);
    });
  });

  describe('concurrency: refresh against revocation and version changes', () => {
    const actions: Record<
      string,
      (
        user: { id: string; password: string; universityId: string },
        session: LoginBody,
      ) => Promise<unknown>
    > = {
      logout: (_user, session) =>
        api(b, 'post', '/auth/logout').send({
          refreshToken: session.refreshToken,
        }),
      'logout-all': (_user, session) =>
        api(b, 'post', '/auth/logout-all', session.accessToken),
      'password change': (user, session) =>
        api(b, 'post', '/auth/change-password', session.accessToken).send({
          currentPassword: user.password,
          newPassword: NEW_PASSWORD,
        }),
      'user deactivation': (user) =>
        sql.query(
          `UPDATE users SET is_active = false, session_version = session_version + 1 WHERE id = $1`,
          [user.id],
        ),
      'university deactivation': (user) =>
        sql.query(`UPDATE universities SET is_active = false WHERE id = $1`, [
          user.universityId,
        ]),
    };

    for (const [name, action] of Object.entries(actions)) {
      it(`leaves nothing usable when a refresh races ${name}`, async () => {
        for (let round = 0; round < 4; round += 1) {
          const user = await newStudent();
          const session = await signIn(a, user);
          const [refreshed] = await Promise.all([
            refresh(a, session.refreshToken),
            action(user, session),
          ]);
          expect([200, 401]).toContain(refreshed.status);
          expect((await me(c, session.accessToken)).status).toBe(401);
          if (refreshed.status === 200) {
            expect((await me(c, refreshed.body.accessToken)).status).toBe(401);
            expect((await refresh(d, refreshed.body.refreshToken)).status).toBe(
              401,
            );
          }
        }
      });
    }
  });

  describe('concurrency: login against credential and account changes', () => {
    it('never leaves a usable session from a login that raced a password change', async () => {
      for (let round = 0; round < 4; round += 1) {
        const user = await newStudent();
        const session = await signIn(a, user);
        const [attempt] = await Promise.all([
          login(b, user.email, user.password),
          api(c, 'post', '/auth/change-password', session.accessToken).send({
            currentPassword: user.password,
            newPassword: NEW_PASSWORD,
          }),
        ]);
        expect([200, 401]).toContain(attempt.status);
        if (attempt.status === 200) {
          // The old-password login completed before the change; the change ended it.
          expect((await me(d, attempt.body.accessToken)).status).toBe(401);
          expect((await refresh(d, attempt.body.refreshToken)).status).toBe(
            401,
          );
        }
        expect((await login(d, user.email, user.password)).status).toBe(401);
        expect((await login(d, user.email, NEW_PASSWORD)).status).toBe(200);
      }
    });

    it('never leaves a usable session from a login that raced a deactivation', async () => {
      for (const target of ['user', 'university'] as const) {
        for (let round = 0; round < 4; round += 1) {
          const user = await newStudent();
          const deactivate =
            target === 'user'
              ? sql.query(
                  `UPDATE users SET is_active = false, session_version = session_version + 1 WHERE id = $1`,
                  [user.id],
                )
              : sql.query(
                  `UPDATE universities SET is_active = false WHERE id = $1`,
                  [user.universityId],
                );
          const [attempt] = await Promise.all([
            login(b, user.email, user.password),
            deactivate,
          ]);
          expect([200, 401]).toContain(attempt.status);
          if (attempt.status === 200) {
            expect((await me(d, attempt.body.accessToken)).status).toBe(401);
            expect((await refresh(d, attempt.body.refreshToken)).status).toBe(
              401,
            );
          }
          expect((await login(d, user.email, user.password)).status).toBe(401);
        }
      }
    });
  });

  describe('store: controlled races, late saves and missing families', () => {
    const storeOf = (app: TestApp) => app.get(PrismaRefreshTokenStore);
    const opaque = () => randomBytes(16).toString('base64url');
    const record = (
      userId: string,
      claims: { sid: string; sv: number },
      overrides: {
        familyId?: string;
        createdAt?: Date;
        familyExpiresAt?: Date;
      } = {},
    ) => {
      const now = clock.now();
      const familyExpiresAt =
        overrides.familyExpiresAt ??
        new Date(now.getTime() + 7 * 24 * 60 * MINUTE);
      return {
        id: digest(randomBytes(32).toString('base64url')),
        familyId: overrides.familyId ?? opaque(),
        userId,
        createdAt: overrides.createdAt ?? new Date(now.getTime() + 1),
        expiresAt: new Date(now.getTime() + 24 * 60 * MINUTE),
        familyExpiresAt,
        claims,
      };
    };
    const holdLock = async (statements: string[], params: unknown[]) => {
      const holder = await db.owner();
      await holder.query('BEGIN');
      for (const statement of statements) await holder.query(statement, params);
      return {
        commit: async () => {
          await holder.query('COMMIT');
          await holder.end();
        },
      };
    };
    const pending = async (promise: Promise<unknown>): Promise<boolean> => {
      let settled = false;
      void promise.then(
        () => (settled = true),
        () => (settled = true),
      );
      await sleep(400);
      return !settled;
    };

    it('a first-token save waits for an in-flight version bump and then cannot create the family', async () => {
      const user = await newStudent();
      const lock = await holdLock(
        [
          `UPDATE users SET session_version = session_version + 1 WHERE id = $1`,
        ],
        [user.id],
      );
      const familyId = opaque();
      const sid = opaque();
      const save = withNewSession({ userId: user.id, sid, sv: 1 }, () =>
        storeOf(a).saveRefreshToken(
          record(user.id, { sid, sv: 1 }, { familyId }),
        ),
      );
      const outcome = save.then(
        () => 'saved',
        (error: unknown) => error,
      );
      expect(await pending(outcome)).toBe(true);
      await lock.commit();
      expect(await outcome).toBeInstanceOf(SessionNotCreatableError);
      const families = await sql.query(
        `SELECT 1 FROM auth_session_families WHERE id = $1`,
        [familyId],
      );
      expect(families.rowCount).toBe(0);
    });

    it('marking a token used waits for an in-flight revocation and then reports not consumed', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const family = await familyOf(session.accessToken);
      const lock = await holdLock(
        [
          `UPDATE auth_session_families SET revoked_at = now(), revoke_reason = 'LOGOUT' WHERE id = $1`,
        ],
        [family.id],
      );
      const consumed = storeOf(b).markRefreshTokenUsed(
        digest(session.refreshToken),
        clock.now(),
      );
      expect(await pending(consumed)).toBe(true);
      await lock.commit();
      expect(await consumed).toBe(false);
      const token = await sql.query<{ used: boolean }>(
        `SELECT used_at IS NOT NULL AS used FROM auth_refresh_tokens WHERE id = $1`,
        [digest(session.refreshToken)],
      );
      expect(token.rows[0].used).toBe(false);
    });

    it('a late successor saved after revocation is stored but never usable, and does not resurrect the family', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const family = await familyOf(session.accessToken);
      await api(b, 'post', '/auth/logout').send({
        refreshToken: session.refreshToken,
      });
      const before = await familyOf(session.accessToken);
      expect(before.revoked).toBe(true);

      const late = record(
        user.id,
        { sid: claimsOf(session.accessToken).sid as string, sv: 1 },
        {
          familyId: family.id,
          createdAt: clock.now(),
        },
      );
      const familyExpiry = (
        await sql.query<{ ms: number }>(
          `SELECT extract(epoch from expires_at)*1000 AS ms FROM auth_session_families WHERE id = $1`,
          [family.id],
        )
      ).rows[0].ms;
      const successor = {
        ...late,
        familyExpiresAt: new Date(Number(familyExpiry)),
        expiresAt: new Date(Number(familyExpiry) - 1),
      };
      await storeOf(c).saveRefreshToken(successor);
      expect(await storeOf(c).isRefreshTokenFamilyRevoked(family.id)).toBe(
        true,
      );
      expect(
        await storeOf(d).markRefreshTokenUsed(successor.id, clock.now()),
      ).toBe(false);
      expect(await familyOf(session.accessToken)).toEqual(before);
    });

    it('refuses to create a family from a successor-shaped, inconsistent or stale record', async () => {
      const user = await newStudent();
      const store = storeOf(a);
      const sid = opaque();
      const lateFirst = record(
        user.id,
        { sid, sv: 1 },
        {
          createdAt: new Date(clock.now().getTime() + 60_000),
        },
      );
      await expect(store.saveRefreshToken(lateFirst)).rejects.toBeInstanceOf(
        RefreshTokenRecordError,
      );
      await expect(
        store.saveRefreshToken({
          ...record(user.id, { sid, sv: 1 }),
          claims: undefined,
        }),
      ).rejects.toBeInstanceOf(RefreshTokenRecordError);
      await expect(
        withNewSession({ userId: user.id, sid, sv: 99 }, () =>
          store.saveRefreshToken(record(user.id, { sid, sv: 99 })),
        ),
      ).rejects.toBeInstanceOf(SessionNotCreatableError);
      await expect(
        store.saveRefreshToken(record('not-a-uuid', { sid, sv: 1 })),
      ).rejects.toBeInstanceOf(RefreshTokenRecordError);
      const none = await sql.query(
        `SELECT 1 FROM auth_session_families WHERE user_id = $1`,
        [user.id],
      );
      expect(none.rowCount).toBe(0);
    });

    it('rejects a successor whose claims or expiry differ from its immutable family', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const family = await familyOf(session.accessToken);
      const sid = claimsOf(session.accessToken).sid as string;
      const store = storeOf(b);
      const base = record(user.id, { sid, sv: 1 }, { familyId: family.id });
      const stored = await store.getRefreshToken(digest(session.refreshToken));
      expect(stored).toBeDefined();
      const familyExpiresAt = stored!.familyExpiresAt;
      await expect(
        store.saveRefreshToken({
          ...base,
          familyExpiresAt,
          claims: { sid, sv: 2 },
        }),
      ).rejects.toBeInstanceOf(RefreshTokenRecordError);
      await expect(
        store.saveRefreshToken({
          ...base,
          familyExpiresAt: new Date(familyExpiresAt.getTime() - 1_000),
        }),
      ).rejects.toBeInstanceOf(RefreshTokenRecordError);
      const other = await newStudent();
      await expect(
        store.saveRefreshToken({ ...base, familyExpiresAt, userId: other.id }),
      ).rejects.toBeInstanceOf(RefreshTokenRecordError);
    });

    const waitForBlockedBackend = async (): Promise<void> => {
      for (let i = 0; i < 100; i += 1) {
        const blocked = await sql.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        if (blocked.rowCount) return;
        await sleep(50);
      }
      throw new Error('no backend ever blocked on a lock');
    };
    const changePasswordRequest = (
      app: TestApp,
      token: string,
      currentPassword: string,
      newPassword = NEW_PASSWORD,
    ) =>
      api(app, 'post', '/auth/change-password', token)
        .send({ currentPassword, newPassword })
        .then((res) => res);

    it('does not consume a token that expired while the call waited for its locks', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const family = await familyOf(session.accessToken);
      const lock = await holdLock(
        [`SELECT id FROM auth_session_families WHERE id = $1 FOR UPDATE`],
        [family.id],
      );
      const consumed = storeOf(b).markRefreshTokenUsed(
        digest(session.refreshToken),
        clock.now(),
      );
      expect(await pending(consumed)).toBe(true);
      // Past the token's 24 h expiry but well inside the 7 day family lifetime.
      clock.advance(25 * 60 * MINUTE);
      await lock.commit();
      expect(await consumed).toBe(false);
      const token = await sql.query<{ used: boolean }>(
        `SELECT used_at IS NOT NULL AS used FROM auth_refresh_tokens WHERE id = $1`,
        [digest(session.refreshToken)],
      );
      expect(token.rows[0].used).toBe(false);
      expect((await familyOf(session.accessToken)).revoked).toBe(false);
    });

    it('never creates a family from a successor, even one saved within seconds of issuance', async () => {
      const user = await newStudent();
      const store = storeOf(a);
      const sid = opaque();
      const familyId = opaque();
      // createdAt is 1 ms after "issuance": the shape of a genuine first token.
      const successor = record(user.id, { sid, sv: 1 }, { familyId });
      await expect(store.saveRefreshToken(successor)).rejects.toBeInstanceOf(
        RefreshTokenRecordError,
      );
      // A grant for another session or user does not authorize this record.
      for (const grant of [
        { userId: user.id, sid: opaque(), sv: 1 },
        { userId: (await newStudent()).id, sid, sv: 1 },
        { userId: user.id, sid, sv: 2 },
      ]) {
        await expect(
          withNewSession(grant, () => store.saveRefreshToken(successor)),
        ).rejects.toBeInstanceOf(RefreshTokenRecordError);
      }
      const none = await sql.query(
        `SELECT 1 FROM auth_session_families WHERE id = $1`,
        [familyId],
      );
      expect(none.rowCount).toBe(0);
      // The login flow's own grant still creates it.
      await withNewSession({ userId: user.id, sid, sv: 1 }, () =>
        store.saveRefreshToken(successor),
      );
      expect(await store.isRefreshTokenFamilyRevoked(familyId)).toBe(false);
    });

    it('a failed attempt against an old credential version does not touch the new version’s lockout state', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      expect(
        (await changePasswordRequest(b, session.accessToken, user.password))
          .status,
      ).toBe(204);
      const repository = a.get(AuthRepository);
      for (let i = 0; i < 6; i += 1) {
        await repository.recordFailedLogin(user.id, 1, clock.now());
      }
      expect(await userRow(user.id)).toMatchObject({
        failed: 0,
        locked_ms: null,
        first_ms: null,
      });
      await repository.recordFailedLogin(user.id, 2, clock.now());
      expect((await userRow(user.id)).failed).toBe(1);
    });

    it('a login with the old password racing a password change cannot lock the new credentials', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const attempts = Array.from({ length: 6 }, (_, i) =>
        login([b, c, d][i % 3], user.email, user.password),
      );
      const [change] = await Promise.all([
        changePasswordRequest(a, session.accessToken, user.password),
        ...attempts,
      ]);
      expect(change.status).toBe(204);
      // Attempts that were verified before the change were counted against
      // version 1 and discarded; whatever was counted afterwards is genuine,
      // and the new password still works unless the genuine failures locked it.
      const row = await userRow(user.id);
      expect(row.version).toBe(2);
      if (row.locked_ms === null) {
        expect((await login(d, user.email, NEW_PASSWORD)).status).toBe(200);
      }
    });

    it('a password change waits for an in-flight single-session logout and is then refused', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const family = await familyOf(session.accessToken);
      const before = await userRow(user.id);
      const lock = await holdLock(
        [
          `UPDATE auth_session_families SET revoked_at = now(), revoke_reason = 'LOGOUT' WHERE id = $1`,
        ],
        [family.id],
      );
      const change = changePasswordRequest(
        b,
        session.accessToken,
        user.password,
      );
      await waitForBlockedBackend();
      await lock.commit();
      expect((await change).status).toBe(401);
      expect(await userRow(user.id)).toEqual(before);
      expect((await login(c, user.email, user.password)).status).toBe(200);
      expect((await login(c, user.email, NEW_PASSWORD)).status).toBe(401);
    });

    it('a password change waits for an in-flight lockout and is then refused without changing anything', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const before = await userRow(user.id);
      const lock = await holdLock(
        [
          `UPDATE users SET failed_login_attempts = 5, first_failed_login_at = now(),
                            locked_until = now() + interval '15 minutes' WHERE id = $1`,
        ],
        [user.id],
      );
      const change = changePasswordRequest(
        b,
        session.accessToken,
        user.password,
      );
      await waitForBlockedBackend();
      await lock.commit();
      expect((await change).status).toBe(403);
      const after = await userRow(user.id);
      expect(after.hash).toBe(before.hash);
      expect(after.version).toBe(1);
      expect(after.failed).toBe(5);
    });

    it('a password change from a revoked, expired or foreign family is refused by the repository', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      const sid = claimsOf(session.accessToken).sid as string;
      const repository = a.get(AuthRepository);
      const hash = (await userRow(user.id)).hash;
      const change = (userId: string, sessionId: string, at = clock.now()) =>
        repository.changePassword(userId, sessionId, 1, hash, at);
      const other = await newStudent();
      expect(await change(other.id, sid)).toBe('stale');
      expect(await change(user.id, opaque())).toBe('stale');
      expect(
        await change(
          user.id,
          sid,
          new Date(clock.now().getTime() + 8 * 24 * 60 * MINUTE),
        ),
      ).toBe('stale');
      expect((await userRow(user.id)).version).toBe(1);
    });

    it('accepts any password that satisfies the normalized length policy for both change and login', async () => {
      // 128 code points after NFKC but 384 UTF-16 units as submitted (decomposed Hangul).
      const composed = Array.from({ length: 128 }, (_, i) =>
        String.fromCodePoint(
          0xac00 + (i % 19) * 588 + ((i * 7) % 21) * 28 + 1 + (i % 27),
        ),
      ).join('');
      const decomposed = composed.normalize('NFD');
      expect(decomposed.length).toBeGreaterThan(256);
      expect(Array.from(composed.normalize('NFKC')).length).toBe(128);

      const user = await newStudent();
      const session = await signIn(a, user);
      expect(
        (
          await changePasswordRequest(
            b,
            session.accessToken,
            user.password,
            decomposed,
          )
        ).status,
      ).toBe(204);
      for (const form of [decomposed, composed]) {
        const res = await login(c, user.email, form);
        expect(res.status).toBe(200);
      }

      // Compatibility characters expand: 8 raw characters become 144 code points.
      const expanding = '\uFDFA'.repeat(8);
      const again = await signIn(d, {
        email: user.email,
        password: decomposed,
      });
      const tooLong = await changePasswordRequest(
        a,
        again.accessToken,
        decomposed,
        expanding,
      );
      expect(tooLong.status).toBe(400);
      expect(JSON.stringify(tooLong.body)).toContain('maxLength');
    });

    it('treats missing families and tokens as unusable', async () => {
      const store = storeOf(a);
      expect(await store.getRefreshToken(digest('missing'))).toBeUndefined();
      expect(await store.isRefreshTokenFamilyRevoked(opaque())).toBe(true);
      expect(
        await store.markRefreshTokenUsed(digest('missing'), clock.now()),
      ).toBe(false);
      await expect(
        store.revokeRefreshTokenFamily(opaque()),
      ).resolves.toBeUndefined();
      await expect(
        store.revokeUserRefreshTokens('not-a-uuid'),
      ).resolves.toBeUndefined();
      await expect(
        store.revokeUserRefreshTokens('ffffffff-ffff-4fff-8fff-ffffffffffff'),
      ).resolves.toBeUndefined();
    });

    it('an expired family refuses consumption', async () => {
      const user = await newStudent();
      const session = await signIn(a, user);
      clock.advance(7 * 24 * 60 * MINUTE + MINUTE);
      expect(
        await storeOf(a).isRefreshTokenFamilyRevoked(
          (await familyOf(session.accessToken)).id,
        ),
      ).toBe(true);
      expect((await refresh(b, session.refreshToken)).status).toBe(401);
    });
  });

  describe('responses never carry sensitive data', () => {
    it('keeps credentials, hashes and digests out of every response and of the logs', async () => {
      const writes: string[] = [];
      const spies = [process.stdout, process.stderr].map((stream) =>
        vi.spyOn(stream, 'write').mockImplementation(((
          chunk: string | Uint8Array,
        ) => {
          writes.push(String(chunk));
          return true;
        }) as typeof process.stdout.write),
      );
      const warn = vi.spyOn(Logger.prototype, 'warn');
      try {
        const user = await newStudent();
        const bodies: string[] = [];
        const record = (res: { text: string }) => bodies.push(res.text);
        record(await login(a, user.email, 'wrong password attempt'));
        const session = await signIn(a, user);
        const rotated = await refresh(a, session.refreshToken);
        record(rotated);
        record(await refresh(a, session.refreshToken));
        record(await me(a, rotated.body.accessToken));
        record(
          await api(
            a,
            'post',
            '/auth/change-password',
            rotated.body.accessToken,
          ).send({
            currentPassword: 'definitely not it',
            newPassword: NEW_PASSWORD,
          }),
        );
        const hash = (await userRow(user.id)).hash;
        const joined = bodies.join('\n');
        for (const secret of [
          user.password,
          hash,
          NEW_PASSWORD,
          digest(session.refreshToken),
        ]) {
          expect(joined).not.toContain(secret);
        }
        const logged = writes.join('') + JSON.stringify(warn.mock.calls);
        for (const secret of [
          user.password,
          hash,
          NEW_PASSWORD,
          session.refreshToken,
          rotated.body.refreshToken,
          session.accessToken,
        ]) {
          expect(logged).not.toContain(secret);
        }
      } finally {
        warn.mockRestore();
        spies.forEach((spy) => spy.mockRestore());
      }
    });
  });
});
