import { PrismaPg } from '@prisma/adapter-pg';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import {
  bootstrapPlatformAdmin,
  BootstrapError,
  CONFIRMATION_PHRASE,
  runBootstrapFlow,
  type BootstrapStore,
  type PromptIo,
} from '../../src/database/bootstrap/bootstrap-platform-admin.js';
import { createPrismaBootstrapStore } from '../../src/database/bootstrap/prisma-bootstrap-store.js';
import {
  configureAuthEnvironment,
  createAuthDatabase,
  hashForSeed,
  seedUser,
} from './auth-test-kit.js';
import { assertHarnessUrl, type TestDatabase } from './harness.js';

const PASSWORD = 'violet-lantern-orbit-42';
const hasher = { hash: hashForSeed };

describe('Platform Admin bootstrap (disposable PostgreSQL)', () => {
  let db: TestDatabase;
  let sql: pg.Client;
  let env: ReturnType<typeof configureAuthEnvironment>;
  const clients: PrismaClient[] = [];

  const newClient = () => {
    const client = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: assertHarnessUrl(db.ownerUrl, 'owner'),
        max: 1,
      }),
    });
    clients.push(client);
    return client;
  };
  const adminRows = async () =>
    (
      await sql.query<{
        id: string;
        email: string;
        university_id: string | null;
        is_active: boolean;
        must_change_password: boolean;
        role: string;
        password_hash: string;
        session_version: number;
      }>(`SELECT * FROM users WHERE role = 'PLATFORM_ADMIN'`)
    ).rows;
  const identity = { email: 'root@gpmp.test', fullName: 'Root Admin' };

  beforeAll(async () => {
    db = await createAuthDatabase();
    env = configureAuthEnvironment(db);
    sql = await db.owner();
  }, 120_000);

  afterEach(async () => {
    await sql.query('DELETE FROM auth_refresh_tokens');
    await sql.query('DELETE FROM auth_session_families');
    await sql.query('DELETE FROM users');
  });

  afterAll(async () => {
    await Promise.all(clients.map((c) => c.$disconnect()));
    await sql.end();
    env.restore();
    await db.drop();
  });

  it('dry run makes no writes', async () => {
    const store = createPrismaBootstrapStore(newClient());
    const outcome = await bootstrapPlatformAdmin(
      { store, hasher },
      identity,
      null,
      'dry-run',
    );
    expect(outcome.action).toBe('would-create');
    expect(await adminRows()).toHaveLength(0);
    const { rows } = await sql.query('SELECT count(*)::int AS n FROM users');
    expect(rows[0].n).toBe(0);
  });

  it('creates exactly one correctly shaped account with a verifiable hash', async () => {
    const store = createPrismaBootstrapStore(newClient());
    const outcome = await bootstrapPlatformAdmin(
      { store, hasher },
      { email: 'root@gpmp.test', fullName: 'Root Admin' },
      PASSWORD,
      'apply',
    );
    const rows = await adminRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: outcome.userId,
      email: 'root@gpmp.test',
      role: 'PLATFORM_ADMIN',
      university_id: null,
      is_active: true,
      must_change_password: true,
    });
    expect(rows[0].password_hash).not.toContain(PASSWORD);
    const { rows: counts } = await sql.query(
      `SELECT (SELECT count(*) FROM universities)::int AS u,
              (SELECT count(*) FROM auth_session_families)::int AS f,
              (SELECT count(*) FROM auth_refresh_tokens)::int AS t`,
    );
    expect(counts[0]).toEqual({ u: 0, f: 0, t: 0 });
  });

  it('applies NFKC so a full-width password signs in normalized', async () => {
    const store = createPrismaBootstrapStore(newClient());
    await bootstrapPlatformAdmin(
      { store, hasher: { hash: (p) => hashForSeed(p) } },
      identity,
      'ｖｉｏｌｅｔ-lantern-orbit-42',
      'apply',
    );
    expect(await adminRows()).toHaveLength(1);
  });

  it('refuses when any Platform Administrator exists, including an inactive one', async () => {
    const existing = await seedUser(sql, {
      role: 'PLATFORM_ADMIN',
      isActive: false,
    });
    const store = createPrismaBootstrapStore(newClient());
    await expect(
      bootstrapPlatformAdmin({ store, hasher }, identity, PASSWORD, 'apply'),
    ).rejects.toMatchObject({ code: 'ADMIN_EXISTS' });
    const rows = await adminRows();
    expect(rows.map((r) => r.id)).toEqual([existing.id]);
    expect(rows[0].password_hash).not.toBe('');
  });

  it('does not take over an existing email', async () => {
    await seedUser(sql, { role: 'LECTURER', email: identity.email });
    const store = createPrismaBootstrapStore(newClient());
    await expect(
      bootstrapPlatformAdmin({ store, hasher }, identity, PASSWORD, 'apply'),
    ).rejects.toMatchObject({ code: 'EMAIL_TAKEN' });
    expect(await adminRows()).toHaveLength(0);
  });

  it('creates at most one account across concurrent independent connections', async () => {
    // Every attempt passes the pre-transaction check before any commits.
    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const attempts = Array.from({ length: 6 }, (_, i) => {
      const inner = createPrismaBootstrapStore(newClient());
      const store: BootstrapStore = {
        countPlatformAdmins: async () => {
          const n = await inner.countPlatformAdmins();
          arrived += 1;
          if (arrived === 6) {
            release();
          }
          await gate;
          return n;
        },
        transaction: (work) => inner.transaction(work),
      };
      return bootstrapPlatformAdmin(
        { store, hasher },
        { email: `root${i}@gpmp.test`, fullName: 'Root Admin' },
        PASSWORD,
        'apply',
      );
    });
    const results = await Promise.allSettled(attempts);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) {
      if (r.status === 'rejected') {
        expect(r.reason).toBeInstanceOf(BootstrapError);
        expect((r.reason as BootstrapError).code).toBe('ADMIN_EXISTS');
      }
    }
    expect(await adminRows()).toHaveLength(1);
  }, 60_000);

  it('rolls back when the work fails after the insert', async () => {
    const inner = createPrismaBootstrapStore(newClient());
    const failing: BootstrapStore = {
      countPlatformAdmins: () => inner.countPlatformAdmins(),
      transaction: (work) =>
        inner.transaction(async (tx) => {
          const wrapped = {
            ...tx,
            createPlatformAdmin: async (
              admin: Parameters<typeof tx.createPlatformAdmin>[0],
            ) => {
              await tx.createPlatformAdmin(admin);
              throw new Error('injected failure');
            },
          };
          return work(wrapped);
        }),
    };
    await expect(
      bootstrapPlatformAdmin(
        { store: failing, hasher },
        identity,
        PASSWORD,
        'apply',
      ),
    ).rejects.toThrow('injected failure');
    expect(await adminRows()).toHaveLength(0);
    // The lock was released with the transaction: a later attempt succeeds.
    await bootstrapPlatformAdmin(
      { store: inner, hasher },
      identity,
      PASSWORD,
      'apply',
    );
    expect(await adminRows()).toHaveLength(1);
  });

  it('prints no password, hash or full email through the interactive flow', async () => {
    const answers = [identity.email, identity.fullName, CONFIRMATION_PHRASE];
    const secrets = [PASSWORD, PASSWORD];
    const io: PromptIo = {
      ask: () => Promise.resolve(answers.shift() ?? ''),
      askSecret: () => Promise.resolve(secrets.shift() ?? ''),
      close: () => undefined,
    };
    const lines: string[] = [];
    await runBootstrapFlow(
      {
        store: createPrismaBootstrapStore(newClient()),
        hasher,
        io,
        log: (l) => lines.push(l),
      },
      'apply',
    );
    const [row] = await adminRows();
    const output = lines.join('\n');
    expect(output).not.toContain(PASSWORD);
    expect(output).not.toContain(row.password_hash);
    expect(output).not.toContain(identity.email);
    expect(output).toContain(row.id);
  });

  describe('first login', () => {
    let app: INestApplication<App>;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleRef.createNestApplication<INestApplication<App>>();
      configureApp(app);
      await app.init();
    }, 60_000);

    afterAll(async () => {
      await app?.close();
    });

    it('signs in with must_change_password and is restricted until the password changes', async () => {
      await bootstrapPlatformAdmin(
        { store: createPrismaBootstrapStore(newClient()), hasher },
        identity,
        PASSWORD,
        'apply',
      );
      const server = app.getHttpServer();
      const login = await request(server)
        .post('/api/v1/auth/login')
        .send({ email: 'ROOT@gpmp.test', password: PASSWORD })
        .expect(200);
      const token = (login.body as { accessToken: string }).accessToken;

      const me = await request(server)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(
        (me.body as { mustChangePassword: boolean }).mustChangePassword,
      ).toBe(true);

      // A refresh does not clear the restriction.
      const refreshed = await request(server)
        .post('/api/v1/auth/refresh')
        .send({
          refreshToken: (login.body as { refreshToken: string }).refreshToken,
        })
        .expect(200);
      const next = (refreshed.body as { accessToken: string }).accessToken;
      const me2 = await request(server)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${next}`)
        .expect(200);
      expect(
        (me2.body as { mustChangePassword: boolean }).mustChangePassword,
      ).toBe(true);

      await request(server)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${next}`)
        .send({
          currentPassword: PASSWORD,
          newPassword: 'another-long-passphrase-77',
        })
        .expect(204);
      const [row] = await adminRows();
      expect(row.must_change_password).toBe(false);
      await request(server)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${next}`)
        .expect(401);
    }, 60_000);
  });
});
