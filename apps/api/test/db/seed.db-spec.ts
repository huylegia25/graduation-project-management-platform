import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createPrismaSeedDatabase } from '../../src/database/seed/prisma-seed-database.js';
import {
  SeedConflictError,
  seedWorkflowComponentDefinitions,
  type SeedDatabase,
} from '../../src/database/seed/seed-workflow-component-definitions.js';
import {
  assertSeedTarget,
  SeedGuardError,
} from '../../src/database/seed/seed-guard.js';
import { WORKFLOW_COMPONENT_DEFINITION_SEEDS } from '../../src/database/seed/workflow-component-definitions.data.js';
import {
  assertHarnessUrl,
  createTestDatabase,
  MIGRATION_1,
  MIGRATION_2,
  replayMigrations,
  type TestDatabase,
} from './harness.js';

const SEEDS = WORKFLOW_COMPONENT_DEFINITION_SEEDS;

let db: TestDatabase;
const clients: PrismaClient[] = [];

function newClient(): PrismaClient {
  const client = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: assertHarnessUrl(db.ownerUrl, 'owner'),
      max: 1,
    }),
  });
  clients.push(client);
  return client;
}

async function sql<T extends object = Record<string, unknown>>(
  text: string,
): Promise<T[]> {
  const admin = await db.admin();
  try {
    return (await admin.query(text)).rows as T[];
  } finally {
    await admin.end();
  }
}

const count = async () =>
  Number(
    (
      await sql<{ n: string }>(
        'SELECT count(*) AS n FROM workflow_component_definitions',
      )
    )[0].n,
  );

beforeAll(async () => {
  db = await createTestDatabase();
  await replayMigrations(db, [MIGRATION_1, MIGRATION_2]);
});

afterEach(async () => {
  await sql('TRUNCATE workflow_component_definitions');
  await Promise.all(clients.splice(0).map((c) => c.$disconnect()));
});

afterAll(async () => db?.drop());

describe('seed guard', () => {
  it('still refuses harness and loopback targets (no loopback exception)', () => {
    const url = assertHarnessUrl(db.ownerUrl, 'owner');
    expect(() => assertSeedTarget({})).toThrow(SeedGuardError);
    expect(() =>
      assertSeedTarget({
        SEED_EXPECTED_PROJECT_REF: 'abcdefghijklmnopqrst',
        DIRECT_URL: url,
        DATABASE_URL: url,
      }),
    ).toThrow(SeedGuardError);
  });
});

describe('seedWorkflowComponentDefinitions (real adapter)', () => {
  it('dry-run reports four creates and writes nothing', async () => {
    const report = await seedWorkflowComponentDefinitions(
      createPrismaSeedDatabase(newClient()),
      SEEDS,
      'dry-run',
    );
    expect(report.written).toBe(0);
    expect(report.items.map((i) => i.action)).toEqual(Array(4).fill('create'));
    expect(await count()).toBe(0);
  });

  it('creates the four definitions, then is idempotent', async () => {
    const seed = createPrismaSeedDatabase(newClient());
    const first = await seedWorkflowComponentDefinitions(seed, SEEDS, 'apply');
    expect(first.written).toBe(4);
    const before = await sql(
      'SELECT id, key, version, is_active, created_at, updated_at FROM workflow_component_definitions ORDER BY key',
    );
    expect(before).toHaveLength(4);

    const second = await seedWorkflowComponentDefinitions(seed, SEEDS, 'apply');
    expect(second.written).toBe(0);
    expect(second.items.map((i) => i.action)).toEqual(
      Array(4).fill('unchanged'),
    );
    const after = await sql(
      'SELECT id, key, version, is_active, created_at, updated_at FROM workflow_component_definitions ORDER BY key',
    );
    expect(after).toEqual(before);

    const dry = await seedWorkflowComponentDefinitions(seed, SEEDS, 'dry-run');
    expect(dry.items.map((i) => i.action)).toEqual(Array(4).fill('unchanged'));
  });

  it('preserves an inactive definition and creates no replacement', async () => {
    const seed = createPrismaSeedDatabase(newClient());
    await seedWorkflowComponentDefinitions(seed, SEEDS, 'apply');
    await sql(
      `UPDATE workflow_component_definitions SET is_active = false WHERE key = 'TOPIC_REGISTRATION'`,
    );
    const report = await seedWorkflowComponentDefinitions(seed, SEEDS, 'apply');
    expect(report.written).toBe(0);
    const rows = await sql<{ is_active: boolean }>(
      `SELECT is_active FROM workflow_component_definitions WHERE key = 'TOPIC_REGISTRATION'`,
    );
    expect(rows).toEqual([{ is_active: false }]);
    expect(await count()).toBe(4);
  });

  it('rejects conflicts before any write', async () => {
    const seed = createPrismaSeedDatabase(newClient());
    await seedWorkflowComponentDefinitions(seed, SEEDS, 'apply');
    await sql(
      `DELETE FROM workflow_component_definitions WHERE key = 'PROJECT_COMPLETION'`,
    );
    await sql(
      `UPDATE workflow_component_definitions SET display_name = 'Changed' WHERE key = 'TOPIC_REGISTRATION'`,
    );
    const error = await seedWorkflowComponentDefinitions(
      seed,
      SEEDS,
      'apply',
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SeedConflictError);
    expect((error as SeedConflictError).report.written).toBe(0);
    // The missing definition was not created even though it could have been.
    expect(await count()).toBe(3);
  });

  it('rolls back writes already made when a later write fails (injected failure)', async () => {
    const real = createPrismaSeedDatabase(newClient());
    let creates = 0;
    const failing: SeedDatabase = {
      transaction: (work) =>
        real.transaction((tx) =>
          work({
            ...tx,
            create: async (definition) => {
              if (creates === 2) throw new Error('injected failure');
              await tx.create(definition);
              creates += 1;
            },
          }),
        ),
    };
    await expect(
      seedWorkflowComponentDefinitions(failing, SEEDS, 'apply'),
    ).rejects.toThrow('injected failure');
    expect(creates).toBe(2);
    expect(await count()).toBe(0);
  });

  it('rolls back writes already made when the database rejects a later row', async () => {
    const seed = createPrismaSeedDatabase(newClient());
    const invalid = [SEEDS[0], { ...SEEDS[1], key: 'lower_case_is_invalid' }];
    await expect(
      seedWorkflowComponentDefinitions(seed, invalid, 'apply'),
    ).rejects.toThrow();
    expect(await count()).toBe(0);
  });

  it('serializes concurrent runs with the advisory lock and creates no duplicates', async () => {
    const realA = createPrismaSeedDatabase(newClient());
    const realB = createPrismaSeedDatabase(newClient());

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signalAcquired!: () => void;
    const acquired = new Promise<void>((resolve) => (signalAcquired = resolve));

    // A takes the real lock, then holds its transaction open until released.
    const holdingA: SeedDatabase = {
      transaction: (work) =>
        realA.transaction((tx) =>
          work({
            ...tx,
            acquireLock: async () => {
              await tx.acquireLock();
              signalAcquired();
              await gate;
            },
          }),
        ),
    };

    const runA = seedWorkflowComponentDefinitions(holdingA, SEEDS, 'apply');
    await acquired;
    const runB = seedWorkflowComponentDefinitions(realB, SEEDS, 'apply');

    // Deterministic synchronization: wait until B is blocked on the advisory lock.
    const deadline = Date.now() + 15_000;
    let waiting = 0;
    while (Date.now() < deadline) {
      waiting = (
        await sql<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = '${db.name}' AND wait_event_type = 'Lock' AND wait_event = 'advisory'`,
        )
      )[0].n;
      if (waiting > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(waiting).toBe(1);
    expect(await count()).toBe(0);

    release();
    const [a, b] = await Promise.all([runA, runB]);
    expect(a.written).toBe(4);
    expect(b.written).toBe(0);
    expect(b.items.map((i) => i.action)).toEqual(Array(4).fill('unchanged'));
    expect(await count()).toBe(4);

    const locks = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory'`,
    );
    expect(locks[0].n).toBe(0); // transaction-level lock released
  });
});
