import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseService } from '../../src/database/database.service.js';
import { DatabaseNotConfiguredError } from '../../src/database/database-ssl.js';
import {
  assertHarnessUrl,
  createTestDatabase,
  MIGRATION_1,
  MIGRATION_2,
  replayMigrations,
  type TestDatabase,
} from './harness.js';

let db: TestDatabase | undefined;
let service: DatabaseService | undefined;

async function setup(): Promise<DatabaseService> {
  db = await createTestDatabase();
  await replayMigrations(db, [MIGRATION_1, MIGRATION_2]);
  // Set only after the isolation guard accepted the target.
  process.env.DATABASE_URL = assertHarnessUrl(db.ownerUrl, 'owner');
  service = new DatabaseService();
  return service;
}

afterEach(async () => {
  delete process.env.DATABASE_URL;
  await service?.onModuleDestroy();
  service = undefined;
  await db?.drop();
  db = undefined;
});

describe('DatabaseService against the temporary PostgreSQL', () => {
  it('is lazy: throws when unconfigured and creates no client until used', async () => {
    delete process.env.DATABASE_URL;
    service = new DatabaseService();
    expect(() => service!.getClient()).toThrow(DatabaseNotConfiguredError);
    await expect(service.ping()).rejects.toBeInstanceOf(
      DatabaseNotConfiguredError,
    );
    // Nothing is created until the first use.
    expect((service as unknown as { client?: unknown }).client).toBeUndefined();
  });

  it('connects, reuses one client and runs representative queries', async () => {
    const svc = await setup();
    expect((svc as unknown as { client?: unknown }).client).toBeUndefined();
    await svc.ping();
    const first = svc.getClient();
    expect(svc.getClient()).toBe(first);

    expect(await first.workflowComponentDefinition.count()).toBe(0);
    const [{ ssl }] = await first.$queryRaw<{ ssl: boolean }[]>`
      SELECT coalesce(bool_or(ssl), false) AS ssl
        FROM pg_stat_ssl WHERE pid = pg_backend_pid()`;
    // Loopback connections are intentionally plain; Supabase TLS is verified separately.
    expect(ssl).toBe(false);
  });

  it('keeps at most one pooled connection under concurrent pings', async () => {
    const svc = await setup();
    await Promise.all(Array.from({ length: 10 }, () => svc.ping()));
    const admin = await db!.admin();
    try {
      const { rows } = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = $1 AND usename = 'gpmp_test_owner'`,
        [db!.name],
      );
      expect(rows[0].n).toBeLessThanOrEqual(1);
    } finally {
      await admin.end();
    }
  });

  it('disconnects on destroy and can reconnect afterwards', async () => {
    const svc = await setup();
    await svc.ping();
    const first = svc.getClient();
    await svc.onModuleDestroy();
    const admin = await db!.admin();
    try {
      const { rows } = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = $1 AND usename = 'gpmp_test_owner'`,
        [db!.name],
      );
      expect(rows[0].n).toBe(0);
    } finally {
      await admin.end();
    }
    await svc.ping();
    expect(svc.getClient()).not.toBe(first);
  });
});
