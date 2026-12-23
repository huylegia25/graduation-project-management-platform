import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestDatabase,
  MIGRATION_1,
  MIGRATION_2,
  MIGRATION_3,
  MIGRATION_4,
  MIGRATION_5,
  MIGRATION_6,
  MIGRATION_7,
  MIGRATION_8,
  MIGRATION_9,
  MIGRATION_10,
  migrationDirectories,
  migrationSql,
  replayMigrations,
  runPrisma,
  type TestDatabase,
} from './harness.js';

const TABLE = 'workflow_component_definitions';
const API_ROLES = ['anon', 'authenticated', 'service_role'];

async function tableAcl(db: TestDatabase, table: string) {
  const admin = await db.admin();
  try {
    const { rows } = await admin.query<{ grantee: string; privilege: string }>(
      `SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee,
              a.privilege_type AS privilege
         FROM pg_class c
         CROSS JOIN LATERAL aclexplode(c.relacl) a
         LEFT JOIN pg_roles r ON r.oid = a.grantee
        WHERE c.oid = to_regclass($1)`,
      [`public.${table}`],
    );
    const columnRows = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_attribute
        WHERE attrelid = to_regclass($1) AND attacl IS NOT NULL`,
      [`public.${table}`],
    );
    return { table: rows, columnAclCount: columnRows.rows[0].n };
  } finally {
    await admin.end();
  }
}

async function rlsState(db: TestDatabase, table: string) {
  const admin = await db.admin();
  try {
    const { rows } = await admin.query<{
      enabled: boolean;
      forced: boolean;
      policies: number;
    }>(
      `SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced,
              (SELECT count(*)::int FROM pg_policy WHERE polrelid = c.oid) AS policies
         FROM pg_class c WHERE c.oid = to_regclass($1)`,
      [`public.${table}`],
    );
    return rows[0];
  } finally {
    await admin.end();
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

describe('migration files', () => {
  it('are exactly the ten approved migrations, in order', () => {
    expect(migrationDirectories()).toEqual([
      MIGRATION_1,
      MIGRATION_2,
      MIGRATION_3,
      MIGRATION_4,
      MIGRATION_5,
      MIGRATION_6,
      MIGRATION_7,
      MIGRATION_8,
      MIGRATION_9,
      MIGRATION_10,
    ]);
    expect(migrationSql(MIGRATION_1)).toContain('ENABLE ROW LEVEL SECURITY');
  });
});

describe('migration 1 replayed on a fresh database', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
    await replayMigrations(db, [MIGRATION_1]);
  });
  afterAll(async () => db?.drop());

  it('creates the expected columns', async () => {
    const admin = await db.admin();
    try {
      const { rows } = await admin.query(
        `SELECT column_name, data_type, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema='public' AND table_name=$1
          ORDER BY ordinal_position`,
        [TABLE],
      );
      expect(
        rows.map((r) => [r.column_name, r.data_type, r.is_nullable]),
      ).toEqual([
        ['id', 'uuid', 'NO'],
        ['key', 'character varying', 'NO'],
        ['version', 'integer', 'NO'],
        ['display_name', 'character varying', 'NO'],
        ['description', 'text', 'YES'],
        ['settings_schema', 'jsonb', 'NO'],
        ['is_active', 'boolean', 'NO'],
        ['created_at', 'timestamp with time zone', 'NO'],
        ['updated_at', 'timestamp with time zone', 'NO'],
      ]);
      const byName = Object.fromEntries(rows.map((r) => [r.column_name, r]));
      expect(byName.is_active.column_default).toBe('false');
      expect(byName.id.column_default).toContain('gen_random_uuid');
    } finally {
      await admin.end();
    }
  });

  it('creates the expected constraints, indexes and a single trigger', async () => {
    const admin = await db.admin();
    try {
      const checks = await admin.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint
          WHERE conrelid = to_regclass('public.${TABLE}') AND contype = 'c'
          ORDER BY conname`,
      );
      expect(checks.rows.map((r) => r.conname)).toEqual([
        expect.stringContaining('key_format_check'),
        expect.stringContaining('settings_schema_object_check'),
        expect.stringContaining('version_positive_check'),
      ]);

      const indexes = await admin.query<{
        indexname: string;
        indexdef: string;
      }>(
        `SELECT indexname, indexdef FROM pg_indexes
          WHERE schemaname='public' AND tablename=$1 ORDER BY indexname`,
        [TABLE],
      );
      const names = indexes.rows.map((r) => r.indexname);
      expect(names).toContain('workflow_component_definitions_key_version_key');
      expect(names).toContain(
        'workflow_component_definitions_one_active_per_key_uidx',
      );
      const partial = indexes.rows.find((r) =>
        r.indexname.endsWith('one_active_per_key_uidx'),
      );
      expect(partial?.indexdef).toMatch(/UNIQUE/);
      expect(partial?.indexdef).toMatch(/WHERE/);
      expect(indexes.rows).toHaveLength(3); // primary key + two unique indexes

      const triggers = await admin.query<{ tgname: string }>(
        `SELECT tgname FROM pg_trigger
          WHERE tgrelid = to_regclass('public.${TABLE}') AND NOT tgisinternal`,
      );
      expect(triggers.rows.map((r) => r.tgname)).toEqual([
        'workflow_component_definitions_block_immutable_update_trg',
      ]);
    } finally {
      await admin.end();
    }
  });

  it('enforces the CHECK and unique constraints', async () => {
    const owner = await db.owner();
    const insert = (
      key: string,
      version: number,
      schema: string,
      active = false,
    ) =>
      owner
        .query(
          `INSERT INTO ${TABLE} (key, version, display_name, settings_schema, is_active, updated_at)
           VALUES ($1, $2, 'n', $3::jsonb, $4, now())`,
          [key, version, schema, active],
        )
        .then(
          () => 'ok',
          (error: { code?: string }) => error.code,
        );
    try {
      expect(await insert('ALPHA', 1, '{}', true)).toBe('ok');
      expect(await insert('ALPHA', 1, '{}')).toBe('23505'); // key + version
      expect(await insert('ALPHA', 2, '{}', true)).toBe('23505'); // one active
      expect(await insert('ALPHA', 2, '{}')).toBe('ok'); // inactive 2nd version
      expect(await insert('BETA', 0, '{}')).toBe('23514'); // version >= 1
      expect(await insert('beta', 1, '{}')).toBe('23514'); // key format
      expect(await insert('BETA', 1, '[]')).toBe('23514'); // object only
    } finally {
      await owner.end();
    }
  });

  it('blocks updates of immutable columns but allows the mutable ones', async () => {
    const owner = await db.owner();
    try {
      await owner.query(
        `INSERT INTO ${TABLE} (key, version, display_name, settings_schema, updated_at)
         VALUES ('IMMUTABLE_CASE', 1, 'n', '{}'::jsonb, now())`,
      );
      const attempt = (set: string) =>
        owner
          .query(`UPDATE ${TABLE} SET ${set} WHERE key = 'IMMUTABLE_CASE'`)
          .then(
            () => 'ok',
            (error: { code?: string }) => error.code,
          );
      expect(await attempt(`key = 'OTHER'`)).toBe('23000');
      expect(await attempt('version = 2')).toBe('23000');
      expect(await attempt(`settings_schema = '{"a":1}'::jsonb`)).toBe('23000');
      expect(await attempt(`created_at = now() + interval '1 day'`)).toBe(
        '23000',
      );
      expect(await attempt('id = gen_random_uuid()')).toBe('23000');
      expect(await attempt(`display_name = 'renamed'`)).toBe('ok');
      expect(await attempt(`description = 'text'`)).toBe('ok');
      expect(await attempt('is_active = true')).toBe('ok');
    } finally {
      await owner.end();
    }
  });

  it('enables RLS without policies and revokes anon/authenticated', async () => {
    expect(await rlsState(db, TABLE)).toEqual({
      enabled: true,
      forced: false,
      policies: 0,
    });
    const acl = await tableAcl(db, TABLE);
    const grantees = new Set(acl.table.map((r) => r.grantee));
    expect(grantees.has('anon')).toBe(false);
    expect(grantees.has('authenticated')).toBe(false);
    // service_role keeps its privileges (accepted in D-008); no PUBLIC grants.
    expect(grantees.has('service_role')).toBe(true);
    expect(grantees.has('PUBLIC')).toBe(false);
    expect(acl.columnAclCount).toBe(0);
  });

  it('applies the privileges in practice under each role', async () => {
    const read = `SELECT count(*) FROM ${TABLE}`;
    const write = `INSERT INTO ${TABLE} (key, version, display_name, settings_schema, updated_at) VALUES ('ROLE_PROBE', 1, 'n', '{}'::jsonb, now())`;
    expect(await canAs(db, 'anon', read)).toBe('42501');
    expect(await canAs(db, 'authenticated', read)).toBe('42501');
    expect(await canAs(db, 'anon', write)).toBe('42501');
    expect(await canAs(db, 'authenticated', write)).toBe('42501');
    // service_role bypasses RLS and keeps table privileges.
    expect(await canAs(db, 'service_role', read)).toBe('ok');
    expect(await canAs(db, 'service_role', write)).toBe('ok');
  });
});

describe('migration 2 scenarios', () => {
  it('is a no-op when _prisma_migrations does not exist', async () => {
    const db = await createTestDatabase();
    try {
      await replayMigrations(db, [MIGRATION_1, MIGRATION_2]);
      const admin = await db.admin();
      try {
        const { rows } = await admin.query(
          `SELECT to_regclass('public._prisma_migrations') AS t`,
        );
        expect(rows[0].t).toBeNull();
      } finally {
        await admin.end();
      }
      expect((await rlsState(db, TABLE)).enabled).toBe(true);
    } finally {
      await db.drop();
    }
  });

  it('removes permissive privileges and enables RLS when the table exists', async () => {
    const db = await createTestDatabase();
    try {
      await replayMigrations(db, [MIGRATION_1]);
      const owner = await db.owner();
      try {
        // Default privileges of the harness grant API roles access, like Supabase.
        await owner.query(
          `CREATE TABLE public._prisma_migrations (id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL)`,
        );
        await owner.query(
          `GRANT SELECT ON public._prisma_migrations TO PUBLIC`,
        );
        await owner.query(
          `GRANT SELECT (id) ON public._prisma_migrations TO anon`,
        );
      } finally {
        await owner.end();
      }

      const before = await tableAcl(db, '_prisma_migrations');
      const beforeGrantees = new Set(before.table.map((r) => r.grantee));
      for (const role of [...API_ROLES, 'PUBLIC']) {
        expect(beforeGrantees.has(role)).toBe(true);
      }
      expect(before.columnAclCount).toBeGreaterThan(0);
      expect(await canAs(db, 'anon', 'SELECT 1 FROM _prisma_migrations')).toBe(
        'ok',
      );

      await replayMigrations(db, [MIGRATION_2]);

      const after = await tableAcl(db, '_prisma_migrations');
      expect(
        after.table.filter((r) => r.grantee !== 'gpmp_test_owner'),
      ).toEqual([]);
      expect(after.columnAclCount).toBe(0);
      expect(await rlsState(db, '_prisma_migrations')).toEqual({
        enabled: true,
        forced: false,
        policies: 0,
      });
      for (const role of API_ROLES) {
        expect(await canAs(db, role, 'SELECT 1 FROM _prisma_migrations')).toBe(
          '42501',
        );
      }
      // The owner keeps access, so Prisma bookkeeping keeps working.
      const owner2 = await db.owner();
      try {
        await owner2.query('SELECT count(*) FROM _prisma_migrations');
      } finally {
        await owner2.end();
      }
    } finally {
      await db.drop();
    }
  });

  it('is idempotent when replayed', async () => {
    const db = await createTestDatabase();
    try {
      await replayMigrations(db, [MIGRATION_1, MIGRATION_2, MIGRATION_2]);
    } finally {
      await db.drop();
    }
  });
});

describe('prisma migrate deploy on a fresh isolated database', () => {
  it('applies all migrations and secures _prisma_migrations', async () => {
    const db = await createTestDatabase();
    try {
      const deploy = runPrisma(db, ['migrate', 'deploy']);
      expect(deploy.status, deploy.output).toBe(0);
      expect(deploy.output).toContain(MIGRATION_1);
      expect(deploy.output).toContain(MIGRATION_2);
      expect(deploy.output).toContain(MIGRATION_3);
      expect(deploy.output).toContain(MIGRATION_4);
      expect(deploy.output).toContain(MIGRATION_5);
      expect(deploy.output).toContain(MIGRATION_6);
      expect(deploy.output).toContain(MIGRATION_7);
      expect(deploy.output).toContain(MIGRATION_8);
      expect(deploy.output).toContain(MIGRATION_9);
      expect(deploy.output).toContain(MIGRATION_10);

      const status = runPrisma(db, ['migrate', 'status']);
      expect(status.status, status.output).toBe(0);
      expect(status.output).toContain('Database schema is up to date');

      const admin = await db.admin();
      try {
        const { rows } = await admin.query<{
          migration_name: string;
          finished_at: Date | null;
          rolled_back_at: Date | null;
        }>(
          `SELECT migration_name, finished_at, rolled_back_at
             FROM _prisma_migrations ORDER BY migration_name`,
        );
        expect(rows.map((r) => r.migration_name)).toEqual([
          MIGRATION_1,
          MIGRATION_2,
          MIGRATION_3,
          MIGRATION_4,
          MIGRATION_5,
          MIGRATION_6,
          MIGRATION_7,
          MIGRATION_8,
          MIGRATION_9,
          MIGRATION_10,
        ]);
        expect(rows.every((r) => r.finished_at && !r.rolled_back_at)).toBe(
          true,
        );

        const invitationIndexes = await admin.query(`
          SELECT i.relname AS name, x.indisunique AS is_unique,
                 x.indisvalid AS is_valid, x.indisready AS is_ready,
                 pg_get_expr(x.indpred, x.indrelid) AS predicate,
                 pg_get_indexdef(x.indexrelid) AS definition
          FROM pg_index x
          JOIN pg_class i ON i.oid = x.indexrelid
          WHERE x.indrelid = 'public.registration_members'::regclass
            AND i.relname IN ('registration_members_active_student_term_key',
                              'registration_members_confirmed_student_term_key')
        `);
        expect(invitationIndexes.rows).toEqual([
          {
            name: 'registration_members_active_student_term_key',
            is_unique: true,
            is_valid: true,
            is_ready: true,
            predicate: 'is_active',
            definition: expect.stringContaining(
              '(student_id, academic_term_id) WHERE is_active',
            ),
          },
        ]);
      } finally {
        await admin.end();
      }

      // On a fresh database Prisma creates _prisma_migrations before migration 2
      // runs, so migration 2 hardens it in the same deploy.
      expect(await rlsState(db, '_prisma_migrations')).toEqual({
        enabled: true,
        forced: false,
        policies: 0,
      });
      const acl = await tableAcl(db, '_prisma_migrations');
      expect(acl.table.filter((r) => r.grantee !== 'gpmp_test_owner')).toEqual(
        [],
      );
      for (const role of API_ROLES) {
        expect(await canAs(db, role, 'SELECT 1 FROM _prisma_migrations')).toBe(
          '42501',
        );
      }
      expect((await rlsState(db, TABLE)).enabled).toBe(true);

      // A second deploy is a no-op.
      const again = runPrisma(db, ['migrate', 'deploy']);
      expect(again.status, again.output).toBe(0);
      expect(again.output).toContain('No pending migrations');
    } finally {
      await db.drop();
    }
  });
});
