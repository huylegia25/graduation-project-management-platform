import {
  Body,
  Controller,
  Get,
  Inject,
  type INestApplication,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { AUTH_CLOCK } from '../../src/auth/auth.constants.js';
import { JwtAuthProvider } from '../../src/auth/jwt-auth.provider.js';
import { DatabaseModule } from '../../src/database/database.module.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { AuthConfigError } from '../../src/config/auth-config.js';
import {
  assertInTenant,
  Authenticated,
  CurrentTenant,
  PublicRoute,
  Roles,
  scopeToUniversity,
  type TenantContext,
} from '../../src/authorization/index.js';
import {
  configureAuthEnvironment,
  createAuthDatabase,
  seedUniversity,
  seedUser,
  TestClock,
  type SeedRole,
} from './auth-test-kit.js';
import type { TestDatabase } from './harness.js';

type TestApp = INestApplication<App>;

// Test-only controller and repository: they live under test/ and are never
// part of the deployed application. `users` stands in for a tenant-owned
// resource because Milestone 2 adds no academic tables.
@Controller('test-authz')
class TestAuthzController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  @Get('no-policy')
  noPolicy() {
    return { ok: true };
  }

  @PublicRoute()
  @Get('public')
  open() {
    return { ok: true };
  }

  @Authenticated()
  @Get('any')
  any() {
    return { ok: true };
  }

  @Roles('PLATFORM_ADMIN')
  @Get('platform')
  platform() {
    return { ok: true };
  }

  @Roles('UNIVERSITY_ADMIN')
  @Get('university-admin')
  universityAdmin() {
    return { ok: true };
  }

  @Roles('LECTURER')
  @Get('lecturer')
  lecturer() {
    return { ok: true };
  }

  @Roles('STUDENT')
  @Get('student')
  student() {
    return { ok: true };
  }

  @Roles('PLATFORM_ADMIN')
  @Get('platform-tenant')
  platformTenant(@CurrentTenant() tenant: TenantContext) {
    return tenant;
  }

  @Roles('UNIVERSITY_ADMIN', 'LECTURER', 'STUDENT')
  @Get('users')
  async list(
    @CurrentTenant() tenant: TenantContext,
    @Query('universityId') spoofed?: string,
  ) {
    const rows = await this.database.getClient().user.findMany({
      where: scopeToUniversity(
        tenant,
        spoofed ? { universityId: spoofed } : {},
      ),
      select: { id: true, universityId: true },
    });
    return rows;
  }

  @Roles('UNIVERSITY_ADMIN', 'LECTURER', 'STUDENT')
  @Get('users/:id')
  async read(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const row = await this.database.getClient().user.findUnique({
      where: { id },
      select: { id: true, universityId: true, fullName: true },
    });
    assertInTenant(tenant, row);
    return row;
  }

  @Roles('UNIVERSITY_ADMIN')
  @Patch('users/:id')
  async rename(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { fullName: string; universityId?: string },
  ) {
    const result = await this.database.getClient().user.updateMany({
      where: scopeToUniversity(tenant, { id }),
      data: { fullName: body.fullName },
    });
    if (result.count !== 1) {
      throw new NotFoundException();
    }
    return { updated: result.count };
  }
}

@Module({ imports: [DatabaseModule], controllers: [TestAuthzController] })
class TestAuthzModule {}

interface LoginBody {
  accessToken: string;
  refreshToken: string;
}

const ROLE_ROUTES: Record<string, SeedRole> = {
  platform: 'PLATFORM_ADMIN',
  'university-admin': 'UNIVERSITY_ADMIN',
  lecturer: 'LECTURER',
  student: 'STUDENT',
};
const ROLES_LIST = Object.values(ROLE_ROUTES);
const APPROVED_ORIGIN = 'https://approved.example.com';

describe('global authentication, authorization and tenant scope (disposable PostgreSQL)', () => {
  let db: TestDatabase;
  let sql: pg.Client;
  let env: ReturnType<typeof configureAuthEnvironment>;
  let app: TestApp;
  const clock = new TestClock();
  const extra: TestApp[] = [];
  let validate: ReturnType<typeof vi.spyOn>;

  const build = async (): Promise<TestApp> => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, TestAuthzModule],
    })
      .overrideProvider(AUTH_CLOCK)
      .useValue(clock.now)
      .compile();
    const instance = moduleRef.createNestApplication<TestApp>();
    configureApp(instance);
    await instance.init();
    return instance;
  };

  beforeAll(async () => {
    db = await createAuthDatabase();
    env = configureAuthEnvironment(db);
    vi.stubEnv('FRONTEND_URL', APPROVED_ORIGIN);
    sql = await db.owner();
    validate = vi.spyOn(
      JwtAuthProvider.prototype as unknown as { validate: () => unknown },
      'validate',
    );
    app = await build();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await Promise.all(extra.map((instance) => instance.close()));
    await sql.end();
    vi.unstubAllEnvs();
    env.restore();
    await db.drop();
  });

  const get = (path: string, token?: string, target: TestApp = app) => {
    const req = request(target.getHttpServer()).get(`/api/v1${path}`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const signIn = async (user: { email: string; password: string }) => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: user.password });
    expect(res.status).toBe(200);
    return res.body as LoginBody;
  };
  const makeUser = async (
    role: SeedRole,
    universityId: string | null,
    options: { mustChangePassword?: boolean; fullName?: string } = {},
  ) => {
    const user = await seedUser(sql, { role, universityId, ...options });
    return { ...user, universityId, tokens: await signIn(user) };
  };

  describe('public routes and unauthenticated access', () => {
    it('serves root, health and explicit public routes without credentials', async () => {
      await request(app.getHttpServer()).get('/').expect(200);
      await get('/health').expect(200);
      await get('/health/db').expect(200);
      await get('/test-authz/public').expect(200);
    });

    it('rejects protected routes without, with malformed and with forged credentials', async () => {
      const uni = await seedUniversity(sql);
      const student = await makeUser('STUDENT', uni);
      await get('/auth/me').expect(401);
      await get('/test-authz/any').expect(401);
      await get('/auth/me', 'not-a-jwt').expect(401);
      const [h, p] = student.tokens.accessToken.split('.');
      await get('/auth/me', `${h}.${p}.AAAA`).expect(401);
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Basic ${student.tokens.accessToken}`)
        .expect(401);
    });

    it('answers 401 before authorization for unauthenticated calls to routes without policy', async () => {
      await get('/test-authz/no-policy').expect(401);
      await get('/test-authz/platform').expect(401);
    });

    it('rejects revoked credentials after logout-all and password change', async () => {
      const uni = await seedUniversity(sql);
      const student = await makeUser('STUDENT', uni);
      await get('/test-authz/any', student.tokens.accessToken).expect(200);
      await request(app.getHttpServer())
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${student.tokens.accessToken}`)
        .expect(204);
      await get('/test-authz/any', student.tokens.accessToken).expect(401);
      await get('/auth/me', student.tokens.accessToken).expect(401);
    });
  });

  describe('deny-by-default and role allowlists', () => {
    it('denies a route without an authorization policy for every role', async () => {
      const uni = await seedUniversity(sql);
      for (const role of ROLES_LIST) {
        const user = await makeUser(
          role,
          role === 'PLATFORM_ADMIN' ? null : uni,
        );
        const res = await get('/test-authz/no-policy', user.tokens.accessToken);
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ statusCode: 403, error: 'Forbidden' });
      }
    });

    it('allows exactly the declared role on each route, without hierarchy', async () => {
      const uni = await seedUniversity(sql);
      for (const role of ROLES_LIST) {
        const user = await makeUser(
          role,
          role === 'PLATFORM_ADMIN' ? null : uni,
        );
        await get('/test-authz/any', user.tokens.accessToken).expect(200);
        for (const [route, routeRole] of Object.entries(ROLE_ROUTES)) {
          const res = await get(
            `/test-authz/${route}`,
            user.tokens.accessToken,
          );
          expect(res.status, `${role} -> ${route}`).toBe(
            role === routeRole ? 200 : 403,
          );
        }
      }
    });

    it('ignores a role claim supplied by the client token', async () => {
      const uni = await seedUniversity(sql);
      const student = await makeUser('STUDENT', uni);
      const me = await get('/auth/me', student.tokens.accessToken).expect(200);
      expect(me.body.role).toBe('STUDENT');
      await get('/test-authz/platform', student.tokens.accessToken).expect(403);
    });

    it('invalidates old tokens when the stored role changes (version raised) and re-reads the role', async () => {
      const uni = await seedUniversity(sql);
      const student = await makeUser('STUDENT', uni);
      await get('/test-authz/student', student.tokens.accessToken).expect(200);
      await sql.query(
        `UPDATE users SET role = 'LECTURER', session_version = session_version + 1 WHERE id = (
        SELECT id FROM users WHERE email = $1)`,
        [student.email],
      );
      await get('/test-authz/student', student.tokens.accessToken).expect(401);
      const fresh = await signIn(student);
      await get('/test-authz/student', fresh.accessToken).expect(403);
      await get('/test-authz/lecturer', fresh.accessToken).expect(200);
    });
  });

  describe('tenant isolation with synthetic data', () => {
    it('scopes list, read and write to the principal university and ignores spoofing', async () => {
      const uniA = await seedUniversity(sql);
      const uniB = await seedUniversity(sql);
      const adminA = await makeUser('UNIVERSITY_ADMIN', uniA);
      const adminB = await makeUser('UNIVERSITY_ADMIN', uniB);
      const lecturerA = await makeUser('LECTURER', uniA);
      const studentB = await makeUser('STUDENT', uniB, {
        fullName: 'Original B',
      });
      const studentBId = (
        await sql.query<{ id: string }>(
          `SELECT id FROM users WHERE email = $1`,
          [studentB.email],
        )
      ).rows[0].id;

      const listA = await get(
        '/test-authz/users',
        adminA.tokens.accessToken,
      ).expect(200);
      expect(listA.body.length).toBeGreaterThan(0);
      expect(
        listA.body.every(
          (row: { universityId: string }) => row.universityId === uniA,
        ),
      ).toBe(true);

      // Client-supplied universityId (query) never widens or redirects scope.
      const spoofed = await get(
        `/test-authz/users?universityId=${uniB}`,
        adminA.tokens.accessToken,
      ).expect(200);
      expect(
        spoofed.body.every(
          (row: { universityId: string }) => row.universityId === uniA,
        ),
      ).toBe(true);

      await get(
        `/test-authz/users/${studentBId}`,
        lecturerA.tokens.accessToken,
      ).expect(404);
      await get(
        `/test-authz/users/${studentBId}`,
        adminB.tokens.accessToken,
      ).expect(200);

      const denied = await request(app.getHttpServer())
        .patch(`/api/v1/test-authz/users/${studentBId}`)
        .set('Authorization', `Bearer ${adminA.tokens.accessToken}`)
        .send({ fullName: 'Hijacked', universityId: uniB });
      expect(denied.status).toBe(404);
      const after = await sql.query<{ full_name: string }>(
        `SELECT full_name FROM users WHERE id = $1`,
        [studentBId],
      );
      expect(after.rows[0].full_name).toBe('Original B');

      await request(app.getHttpServer())
        .patch(`/api/v1/test-authz/users/${studentBId}`)
        .set('Authorization', `Bearer ${adminB.tokens.accessToken}`)
        .send({ fullName: 'Renamed' })
        .expect(200);
    });

    it('gives PLATFORM_ADMIN no implicit academic tenant access', async () => {
      const uni = await seedUniversity(sql);
      const platform = await makeUser('PLATFORM_ADMIN', null);
      await get('/test-authz/users', platform.tokens.accessToken).expect(403);
      await get(
        '/test-authz/platform-tenant',
        platform.tokens.accessToken,
      ).expect(403);
      await request(app.getHttpServer())
        .patch(`/api/v1/test-authz/users/${uni}`)
        .set('Authorization', `Bearer ${platform.tokens.accessToken}`)
        .send({ fullName: 'x' })
        .expect(403);
    });

    it('stops serving a user whose university is deactivated', async () => {
      const uni = await seedUniversity(sql);
      const student = await makeUser('STUDENT', uni);
      await get('/test-authz/student', student.tokens.accessToken).expect(200);
      await sql.query(
        `UPDATE universities SET is_active = false WHERE id = $1`,
        [uni],
      );
      await get('/test-authz/student', student.tokens.accessToken).expect(401);
    });
  });

  describe('must_change_password', () => {
    it('restricts ordinary routes but allows me and change-password until the password changes', async () => {
      const uni = await seedUniversity(sql);
      const user = await makeUser('STUDENT', uni, { mustChangePassword: true });
      const token = user.tokens.accessToken;

      const me = await get('/auth/me', token).expect(200);
      expect(me.body.mustChangePassword).toBe(true);
      const blocked = await get('/test-authz/any', token).expect(403);
      expect(blocked.body).toMatchObject({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Access to this resource is denied.',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
      const wrongRole = await get('/test-authz/platform', token).expect(403);
      expect(wrongRole.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      const roleDenied = await get(
        '/test-authz/platform',
        (await makeUser('STUDENT', uni)).tokens.accessToken,
      ).expect(403);
      expect(roleDenied.body.code).toBeUndefined();
      await get('/test-authz/student', token).expect(403);

      // Refresh must not clear or bypass the restriction.
      const refreshed = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: user.tokens.refreshToken })
        .expect(200);
      await get('/test-authz/any', refreshed.body.accessToken).expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
        .send({
          currentPassword: user.password,
          newPassword: 'violet lanterns drift slowly home',
        })
        .expect(204);

      // Old sessions are revoked; a new login is unrestricted.
      await get('/auth/me', refreshed.body.accessToken).expect(401);
      const relog = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: user.email,
          password: 'violet lanterns drift slowly home',
        })
        .expect(200);
      await get('/test-authz/any', relog.body.accessToken).expect(200);
    });

    it('lets a restricted account sign out of all sessions', async () => {
      const uni = await seedUniversity(sql);
      const user = await makeUser('STUDENT', uni, { mustChangePassword: true });
      await request(app.getHttpServer())
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${user.tokens.accessToken}`)
        .expect(204);
      await get('/auth/me', user.tokens.accessToken).expect(401);
    });

    it('applies a restriction set after the token was issued', async () => {
      const uni = await seedUniversity(sql);
      const user = await makeUser('LECTURER', uni);
      await get('/test-authz/lecturer', user.tokens.accessToken).expect(200);
      await sql.query(
        `UPDATE users SET must_change_password = true WHERE email = $1`,
        [user.email],
      );
      await get('/test-authz/lecturer', user.tokens.accessToken).expect(403);
      await get('/auth/me', user.tokens.accessToken).expect(200);
    });
  });

  describe('guard execution and HTTP surface', () => {
    it('authenticates exactly once per protected request', async () => {
      const uni = await seedUniversity(sql);
      const user = await makeUser('STUDENT', uni);
      validate.mockClear();
      await get('/test-authz/student', user.tokens.accessToken).expect(200);
      expect(validate).toHaveBeenCalledTimes(1);
      validate.mockClear();
      await get('/test-authz/public', user.tokens.accessToken).expect(200);
      expect(validate).not.toHaveBeenCalled();
    });

    it('allows a preflight with the Authorization header and no credentials mode', async () => {
      const res = await request(app.getHttpServer())
        .options('/api/v1/auth/me')
        .set('Origin', APPROVED_ORIGIN)
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'authorization');
      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(APPROVED_ORIGIN);
      expect(res.headers['access-control-allow-headers']).toMatch(
        /authorization/i,
      );
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    });

    it('keeps Swagger assets and OpenAPI JSON outside controller guards and documents bearer auth', async () => {
      const json = await get('/docs-json').expect(200);
      expect(json.body.components.securitySchemes.bearer).toMatchObject({
        type: 'http',
        scheme: 'bearer',
      });
      await get('/docs').expect(200);
      await get('/docs/swagger-ui.css').expect(200);
    });

    it('fails closed with 503 when the database is unavailable', async () => {
      const uni = await seedUniversity(sql);
      const user = await makeUser('STUDENT', uni);
      const original = process.env.DATABASE_URL;
      process.env.DATABASE_URL = '';
      try {
        const offline = await build();
        extra.push(offline);
        const res = await get(
          '/test-authz/student',
          user.tokens.accessToken,
          offline,
        );
        expect(res.status).toBe(503);
        await get('/health', undefined, offline).expect(200);
      } finally {
        process.env.DATABASE_URL = original;
      }
    });

    it('refuses to start without authentication configuration', async () => {
      const saved = process.env.AUTH_JWT_SECRET;
      delete process.env.AUTH_JWT_SECRET;
      try {
        await expect(
          Test.createTestingModule({ imports: [AppModule] }).compile(),
        ).rejects.toBeInstanceOf(AuthConfigError);
      } finally {
        process.env.AUTH_JWT_SECRET = saved;
      }
    });
  });
});
