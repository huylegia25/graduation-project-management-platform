import { describe, expect, it, vi } from 'vitest';
import {
  assertSeedTarget,
  parseSeedArgs,
  SeedGuardError,
} from './seed-guard.js';
import {
  canonicalJson,
  seedWorkflowComponentDefinitions,
  SeedConflictError,
  type ExistingDefinition,
  type SeedDatabase,
  type SeedTransaction,
} from './seed-workflow-component-definitions.js';
import {
  WORKFLOW_COMPONENT_DEFINITION_SEEDS as SEEDS,
  type JsonObject,
} from './workflow-component-definitions.data.js';

describe('seed data', () => {
  it('defines exactly the four approved components at version 1', () => {
    expect(SEEDS.map((s) => s.key)).toEqual([
      'TOPIC_REGISTRATION',
      'PROGRESS_REPORTING',
      'FINAL_DOCUMENT_SUBMISSION',
      'PROJECT_COMPLETION',
    ]);
    for (const seed of SEEDS) {
      expect(seed.version).toBe(1);
      expect(seed.key).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(seed.key.length).toBeLessThanOrEqual(64);
      expect(seed.displayName.length).toBeLessThanOrEqual(128);
    }
  });

  it('uses strict schemas where every property is required', () => {
    for (const { settingsSchema } of SEEDS) {
      const properties = Object.keys(
        settingsSchema.properties as Record<string, unknown>,
      );
      expect(settingsSchema.type).toBe('object');
      expect(settingsSchema.additionalProperties).toBe(false);
      expect([...(settingsSchema.required as string[])].sort()).toEqual(
        properties.sort(),
      );
    }
  });

  it('has defaults that satisfy their own constraints', () => {
    for (const { settingsSchema } of SEEDS) {
      const props = settingsSchema.properties as Record<string, JsonObject>;
      for (const prop of Object.values(props)) {
        if (!('default' in prop)) continue;
        const value = prop.default;
        if (prop.type === 'boolean') expect(typeof value).toBe('boolean');
        if (prop.enum) expect(prop.enum).toContain(value);
        if (prop.type === 'integer') {
          expect(Number.isInteger(value)).toBe(true);
          expect(value as number).toBeGreaterThanOrEqual(
            prop.minimum as number,
          );
          expect(value as number).toBeLessThanOrEqual(prop.maximum as number);
        }
        if (prop.type === 'array') {
          const items = prop.items as JsonObject;
          const list = value as string[];
          expect(list.length).toBeGreaterThanOrEqual(prop.minItems as number);
          expect(new Set(list).size).toBe(list.length);
          for (const entry of list) expect(items.enum).toContain(entry);
        }
      }
    }
  });

  it('records the approved defaults', () => {
    const byKey = Object.fromEntries(SEEDS.map((s) => [s.key, s]));
    const props = (k: string) =>
      byKey[k].settingsSchema.properties as Record<string, JsonObject>;
    expect(props('TOPIC_REGISTRATION').requireLecturerPreference.default).toBe(
      true,
    );
    expect(props('FINAL_DOCUMENT_SUBMISSION').allowedFileTypes.default).toEqual(
      ['PDF', 'DOCX'],
    );
    expect(props('FINAL_DOCUMENT_SUBMISSION').maxFileSizeMiB).toMatchObject({
      minimum: 1,
      maximum: 50,
      default: 20,
    });
    expect(props('PROJECT_COMPLETION').requireEvaluationRecorded.default).toBe(
      false,
    );
    expect(byKey.TOPIC_REGISTRATION.description).not.toMatch(/mandatory/i);
  });
});

function fakeDb(rows: Record<string, ExistingDefinition[]> = {}) {
  const tx = {
    beginReadOnly: vi.fn(async () => {}),
    acquireLock: vi.fn(async () => {}),
    findByKey: vi.fn(async (key: string) => rows[key] ?? []),
    create: vi.fn(async () => {}),
  } satisfies SeedTransaction;
  const transaction = vi.fn(<T>(work: (t: SeedTransaction) => Promise<T>) =>
    work(tx),
  );
  return { db: { transaction } as SeedDatabase, tx, transaction };
}

const existing = (seed = SEEDS[0]): ExistingDefinition => ({
  version: seed.version,
  displayName: seed.displayName,
  description: seed.description,
  settingsSchema: JSON.parse(JSON.stringify(seed.settingsSchema)),
  isActive: false,
});

const identicalRows = () =>
  Object.fromEntries(SEEDS.map((s) => [s.key, [existing(s)]]));

describe('seedWorkflowComponentDefinitions (mock-based)', () => {
  it('creates all definitions on an empty table inside one transaction', async () => {
    const { db, tx, transaction } = fakeDb();
    const report = await seedWorkflowComponentDefinitions(db, SEEDS, 'apply');
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(tx.acquireLock).toHaveBeenCalledTimes(1);
    expect(tx.create).toHaveBeenCalledTimes(4);
    expect(report.written).toBe(4);
    expect(report.items.every((i) => i.action === 'create')).toBe(true);
  });

  it('is idempotent: identical rows are unchanged, even if inactive', async () => {
    const { db, tx } = fakeDb(identicalRows());
    const report = await seedWorkflowComponentDefinitions(db, SEEDS, 'apply');
    expect(tx.create).not.toHaveBeenCalled();
    expect(report.written).toBe(0);
    expect(report.items.every((i) => i.action === 'unchanged')).toBe(true);
  });

  it('ignores JSON key order when comparing schemas', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [{ y: 1, x: 2 }] } })).toBe(
      canonicalJson({ a: { c: [{ x: 2, y: 1 }], d: 2 }, b: 1 }),
    );
  });

  it.each(['displayName', 'description', 'settingsSchema'] as const)(
    'throws a conflict without writing when %s differs',
    async (field) => {
      const rows = identicalRows();
      const row = rows[SEEDS[1].key][0];
      rows[SEEDS[1].key][0] =
        field === 'settingsSchema'
          ? { ...row, settingsSchema: { type: 'object' } }
          : { ...row, [field]: 'different' };
      const { db, tx } = fakeDb(rows);
      const error = await seedWorkflowComponentDefinitions(
        db,
        SEEDS,
        'apply',
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SeedConflictError);
      expect((error as SeedConflictError).report.items[1].reasons).toEqual([
        field,
      ]);
      expect(tx.create).not.toHaveBeenCalled();
    },
  );

  it('conflicts when another version of the key is already active', async () => {
    const other = { ...existing(), version: 2, isActive: true };
    const { db, tx } = fakeDb({ [SEEDS[0].key]: [other] });
    await expect(
      seedWorkflowComponentDefinitions(db, SEEDS, 'apply'),
    ).rejects.toBeInstanceOf(SeedConflictError);
    expect(tx.create).not.toHaveBeenCalled();
  });

  it('propagates a create failure so the transaction rolls back', async () => {
    const { db, tx } = fakeDb();
    tx.create.mockRejectedValueOnce(new Error('boom'));
    await expect(
      seedWorkflowComponentDefinitions(db, SEEDS, 'apply'),
    ).rejects.toThrow('boom');
  });

  it('dry-run is read-only: no lock, no create, reports would-create', async () => {
    const { db, tx } = fakeDb();
    const report = await seedWorkflowComponentDefinitions(db, SEEDS, 'dry-run');
    expect(tx.beginReadOnly).toHaveBeenCalledTimes(1);
    expect(tx.acquireLock).not.toHaveBeenCalled();
    expect(tx.create).not.toHaveBeenCalled();
    expect(report.written).toBe(0);
    expect(report.items.filter((i) => i.action === 'create')).toHaveLength(4);
  });

  it('dry-run reports conflicts without throwing', async () => {
    const rows = identicalRows();
    rows[SEEDS[0].key][0] = { ...rows[SEEDS[0].key][0], displayName: 'x' };
    const { db } = fakeDb(rows);
    const report = await seedWorkflowComponentDefinitions(db, SEEDS, 'dry-run');
    expect(report.items[0].action).toBe('conflict');
  });
});

const REF = 'abcdefghijklmnopqrst';
const goodEnv = (): NodeJS.ProcessEnv => ({
  SEED_EXPECTED_PROJECT_REF: REF,
  DIRECT_URL: `postgresql://postgres.${REF}:pw@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres`,
  DATABASE_URL: `postgresql://postgres.${REF}:pw@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres`,
});

describe('seed guard', () => {
  it('accepts the expected Development target and masks the reference', () => {
    const target = assertSeedTarget(goodEnv());
    expect(target.maskedRef).toBe('abcd...qrst');
    expect(target.port).toBe('5432');
  });

  it.each([
    ['missing expected ref', { SEED_EXPECTED_PROJECT_REF: undefined }],
    ['malformed expected ref', { SEED_EXPECTED_PROJECT_REF: 'short' }],
    ['production NODE_ENV', { NODE_ENV: 'production' }],
    ['Vercel environment', { VERCEL_ENV: 'preview' }],
    ['missing DIRECT_URL', { DIRECT_URL: undefined }],
    ['missing DATABASE_URL', { DATABASE_URL: undefined }],
    [
      'DATABASE_URL on the session pooler port',
      {
        DATABASE_URL: `postgresql://postgres.${REF}:pw@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres`,
      },
    ],
    [
      'DIRECT_URL other project',
      {
        DIRECT_URL:
          'postgresql://postgres.zzzzzzzzzzzzzzzzzzzz:pw@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres',
      },
    ],
    [
      'DATABASE_URL other project',
      {
        DATABASE_URL:
          'postgresql://postgres.zzzzzzzzzzzzzzzzzzzz:pw@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres',
      },
    ],
    [
      'loopback host',
      { DIRECT_URL: `postgresql://postgres.${REF}:pw@localhost:5432/postgres` },
    ],
    [
      'transaction pooler port',
      {
        DIRECT_URL: `postgresql://postgres.${REF}:pw@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres`,
      },
    ],
    ['malformed URL', { DIRECT_URL: 'not a url' }],
  ])('refuses: %s', (_name, override) => {
    expect(() => assertSeedTarget({ ...goodEnv(), ...override })).toThrow(
      SeedGuardError,
    );
  });

  it('never includes credentials in error messages', () => {
    try {
      assertSeedTarget({
        ...goodEnv(),
        DIRECT_URL: `postgresql://postgres.zzzzzzzzzzzzzzzzzzzz:secretpw@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres`,
      });
    } catch (error) {
      expect(String(error)).not.toContain('secretpw');
      expect(String(error)).not.toContain(REF);
    }
  });

  it('requires an explicit --apply flag to write', () => {
    expect(parseSeedArgs([])).toEqual({ apply: false });
    expect(parseSeedArgs(['--apply'])).toEqual({ apply: true });
    expect(() => parseSeedArgs(['--force'])).toThrow(SeedGuardError);
    expect(() => parseSeedArgs(['--apply', 'x'])).toThrow(SeedGuardError);
  });
});
