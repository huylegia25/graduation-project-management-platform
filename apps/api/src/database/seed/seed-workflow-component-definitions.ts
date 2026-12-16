import type {
  JsonValue,
  WorkflowComponentDefinitionSeed,
} from './workflow-component-definitions.data.js';

export interface ExistingDefinition {
  readonly version: number;
  readonly displayName: string;
  readonly description: string | null;
  readonly settingsSchema: unknown;
  readonly isActive: boolean;
}

/** Operations available inside one seed transaction. */
export interface SeedTransaction {
  /** Makes the rest of the transaction read-only (dry-run). */
  beginReadOnly(): Promise<void>;
  /** Serializes concurrent seed runs until the transaction ends. */
  acquireLock(): Promise<void>;
  findByKey(key: string): Promise<readonly ExistingDefinition[]>;
  create(definition: WorkflowComponentDefinitionSeed): Promise<void>;
}

export interface SeedDatabase {
  transaction<T>(work: (tx: SeedTransaction) => Promise<T>): Promise<T>;
}

export type SeedAction = 'create' | 'unchanged' | 'conflict';

export interface SeedItem {
  readonly key: string;
  readonly version: number;
  readonly action: SeedAction;
  /** Names of the differing fields or a reason; never values. */
  readonly reasons: readonly string[];
}

export interface SeedReport {
  readonly mode: 'dry-run' | 'apply';
  readonly items: readonly SeedItem[];
  /** Number of rows written; always 0 in dry-run mode. */
  readonly written: number;
}

export class SeedConflictError extends Error {
  constructor(readonly report: SeedReport) {
    super(
      'Existing workflow component definitions differ from the seed data; nothing was written.',
    );
    this.name = 'SeedConflictError';
  }
}

/** JSON with sorted object keys, so jsonb key order never matters. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return (value as JsonValue[]).map(sortKeys);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}

function classify(
  seed: WorkflowComponentDefinitionSeed,
  existing: readonly ExistingDefinition[],
): SeedItem {
  const base = { key: seed.key, version: seed.version };
  const current = existing.find((row) => row.version === seed.version);

  if (!current) {
    const otherActive = seed.isActive && existing.some((row) => row.isActive);
    return otherActive
      ? {
          ...base,
          action: 'conflict',
          reasons: ['another version of this key is already active'],
        }
      : { ...base, action: 'create', reasons: [] };
  }

  const reasons: string[] = [];
  if (current.displayName !== seed.displayName) reasons.push('displayName');
  if (current.description !== seed.description) reasons.push('description');
  if (
    canonicalJson(current.settingsSchema) !== canonicalJson(seed.settingsSchema)
  ) {
    reasons.push('settingsSchema');
  }
  return reasons.length === 0
    ? { ...base, action: 'unchanged', reasons: [] }
    : { ...base, action: 'conflict', reasons };
}

/**
 * Creates missing catalog definitions in a single transaction.
 *
 * Existing rows are never updated, re-activated, or deleted: identical rows
 * are left alone and any difference aborts and rolls back the whole run. A
 * dry run only reads (read-only transaction, no lock, no writes) and reports
 * what an apply run would do.
 */
export async function seedWorkflowComponentDefinitions(
  db: SeedDatabase,
  definitions: readonly WorkflowComponentDefinitionSeed[],
  mode: 'dry-run' | 'apply',
): Promise<SeedReport> {
  return db.transaction(async (tx) => {
    if (mode === 'dry-run') {
      await tx.beginReadOnly();
    } else {
      await tx.acquireLock();
    }

    const items: SeedItem[] = [];
    for (const definition of definitions) {
      items.push(classify(definition, await tx.findByKey(definition.key)));
    }

    if (mode === 'dry-run') {
      return { mode, items, written: 0 };
    }

    if (items.some((item) => item.action === 'conflict')) {
      throw new SeedConflictError({ mode, items, written: 0 });
    }

    let written = 0;
    for (const [index, definition] of definitions.entries()) {
      if (items[index].action === 'create') {
        await tx.create(definition);
        written += 1;
      }
    }
    return { mode, items, written };
  });
}
