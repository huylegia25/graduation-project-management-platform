import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { inject } from 'vitest';
import {
  ADMIN_USER,
  OWNER_PASSWORD,
  OWNER_USER,
  TEST_DB_PREFIX,
} from './cluster-info.js';

export class IsolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IsolationError';
  }
}

const SERVICE_ROLES = ['anon', 'authenticated', 'service_role'] as const;
const API_ROOT = resolve(process.cwd());
const MIGRATIONS_DIR = join(API_ROOT, 'prisma', 'migrations');

/** Databases created by this process; nothing else is ever connected to. */
const createdDatabases = new Set<string>();
let clusterVerified = false;

function cluster() {
  return inject('pgCluster');
}

/**
 * Isolation guard. Accepts only the exact cluster started by this run's
 * global setup: loopback IPv4 literal, the dynamically allocated port, the
 * harness users, and a database this harness created (or the maintenance
 * database for admin work). Anything else throws before connecting.
 */
export function assertHarnessUrl(
  rawUrl: string,
  role: 'admin' | 'owner',
): string {
  const c = cluster();
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new IsolationError('Database URL is not parseable.');
  }
  const database = decodeURIComponent(url.pathname.slice(1));
  const expectedUser = role === 'admin' ? ADMIN_USER : OWNER_USER;
  const allowedDatabase =
    createdDatabases.has(database) ||
    (role === 'admin' && database === 'postgres');

  if (
    url.protocol !== 'postgresql:' ||
    url.hostname !== c.host ||
    Number(url.port) !== c.port ||
    [5432, 6543].includes(c.port) ||
    decodeURIComponent(url.username) !== expectedUser ||
    url.search !== '' ||
    !allowedDatabase ||
    (database !== 'postgres' && !database.startsWith(TEST_DB_PREFIX))
  ) {
    throw new IsolationError(
      'Refusing to connect: target is not the harness-owned test database.',
    );
  }
  return rawUrl;
}

export function adminUrl(database = 'postgres'): string {
  const c = cluster();
  return `postgresql://${ADMIN_USER}:${c.adminPassword}@${c.host}:${c.port}/${database}`;
}

export function ownerUrl(database: string): string {
  const c = cluster();
  return `postgresql://${OWNER_USER}:${OWNER_PASSWORD}@${c.host}:${c.port}/${database}`;
}

async function connect(
  url: string,
  role: 'admin' | 'owner',
): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: assertHarnessUrl(url, role),
  });
  await client.connect();
  return client;
}

/** Confirms the server is the cluster this run started, once per file. */
async function verifyClusterIdentity(): Promise<void> {
  if (clusterVerified) return;
  const c = cluster();
  const client = await connect(adminUrl(), 'admin');
  try {
    const { rows } = await client.query<{
      dir: string;
      port: number;
      version: string;
    }>(
      `SELECT current_setting('data_directory') AS dir,
              inet_server_port() AS port,
              current_setting('server_version') AS version`,
    );
    const norm = (value: string) => value.replace(/\\/g, '/').toLowerCase();
    if (norm(rows[0].dir) !== norm(c.dataDir) || rows[0].port !== c.port) {
      throw new IsolationError(
        'Connected server is not the harness-owned cluster.',
      );
    }
  } finally {
    await client.end();
  }
  clusterVerified = true;
}

export async function serverVersion(): Promise<string> {
  const client = await connect(adminUrl(), 'admin');
  try {
    const { rows } = await client.query<{ v: string }>(
      `SELECT current_setting('server_version') AS v`,
    );
    return rows[0].v;
  } finally {
    await client.end();
  }
}

export interface TestDatabase {
  readonly name: string;
  readonly ownerUrl: string;
  /** Superuser connection to this database (for inspection and role tests). */
  admin(): Promise<pg.Client>;
  /** Connection as the migration owner (the role that owns the tables). */
  owner(): Promise<pg.Client>;
  drop(): Promise<void>;
}

/**
 * Creates an empty database owned by the unprivileged owner role, with
 * Supabase-like default privileges (new public tables are granted to the API
 * roles) so the migration hardening has something real to remove.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  await verifyClusterIdentity();
  const name = `${TEST_DB_PREFIX}${randomBytes(8).toString('hex')}`;

  const maintenance = await connect(adminUrl(), 'admin');
  try {
    await maintenance.query(`CREATE DATABASE ${name} OWNER ${OWNER_USER}`);
  } finally {
    await maintenance.end();
  }
  createdDatabases.add(name);

  const admin = await connect(adminUrl(name), 'admin');
  try {
    await admin.query(
      `GRANT USAGE ON SCHEMA public TO ${SERVICE_ROLES.join(', ')};
       ALTER DEFAULT PRIVILEGES FOR ROLE ${OWNER_USER} IN SCHEMA public
         GRANT ALL ON TABLES TO ${SERVICE_ROLES.join(', ')}`,
    );
  } finally {
    await admin.end();
  }

  return {
    name,
    ownerUrl: assertHarnessUrl(ownerUrl(name), 'owner'),
    admin: () => connect(adminUrl(name), 'admin'),
    owner: () => connect(ownerUrl(name), 'owner'),
    drop: async () => {
      const client = await connect(adminUrl(), 'admin');
      try {
        await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await client.end();
      }
      createdDatabases.delete(name);
    },
  };
}

export const MIGRATION_1 =
  '20261214163500_create_workflow_component_definitions';
export const MIGRATION_2 = '20261215164500_secure_prisma_migrations_table';
export const MIGRATION_3 = '20261216120000_create_authentication_tables';
export const MIGRATION_4 = '20261219120000_create_academic_terms';
export const MIGRATION_5 = '20261220120000_create_workflow_configurations';
export const MIGRATION_6 = '20261221120000_create_projects_and_registrations';
export const MIGRATION_7 =
  '20261222120000_group_registration_withdrawal_cancellation';
export const MIGRATION_8 =
  '20261223120000_progress_reports_and_final_documents';
export const MIGRATION_9 = '20261224120000_project_evaluation_and_completion';
export const MIGRATION_10 = '20261225120000_create_notifications';
export const MIGRATION_11 =
  '20261226120000_release_unconfirmed_invitation_claims';

export function migrationDirectories(): string[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export function migrationSql(directory: string): string {
  return readFileSync(join(MIGRATIONS_DIR, directory, 'migration.sql'), 'utf8');
}

/** Replays migration files as the owner, unmodified, in the given order. */
export async function replayMigrations(
  db: TestDatabase,
  directories: readonly string[],
): Promise<void> {
  const client = await db.owner();
  try {
    for (const directory of directories) {
      await client.query(migrationSql(directory));
    }
  } finally {
    await client.end();
  }
}

/** Runs the real Prisma CLI against a harness database, in a clean environment. */
export function runPrisma(
  db: TestDatabase,
  args: readonly string[],
): { status: number | null; output: string } {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(DATABASE_|DIRECT_|SEED_|PG|SUPABASE|VERCEL)/i.test(key)) {
      delete env[key];
    }
  }
  env.DIRECT_URL = assertHarnessUrl(db.ownerUrl, 'owner');
  // Prevents prisma.config.ts from loading a real .env file.
  env.DOTENV_CONFIG_PATH = join(API_ROOT, 'test', 'db', '.no-such-env-file');
  env.CHECKPOINT_DISABLE = '1';

  const result = spawnSync(
    process.execPath,
    [join(API_ROOT, 'node_modules', 'prisma', 'build', 'index.js'), ...args],
    { cwd: API_ROOT, env, encoding: 'utf8', timeout: 120_000 },
  );
  return {
    status: result.status,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
  };
}
