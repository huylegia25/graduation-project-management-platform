// Disposable local integration environment (development only; never deployed).
//
// Starts an embedded PostgreSQL cluster on loopback, applies the real Prisma
// migration SQL, inserts synthetic accounts and runs the compiled NestJS API
// against it. Real hosted credentials are never read: the API child gets a
// minimal environment built here, not process.env and not any .env file.
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PasswordHasher } from '@nestjs/authentication';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

export const TEMP_PREFIX = 'gpmp-localdev-';
export const STATE_FILE = join(tmpdir(), 'gpmp-localdev-state.json');
const API_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ADMIN_USER = 'gpmp_local_admin';
const OWNER_USER = 'gpmp_local_owner';
const DB_PREFIX = 'gpmp_local_';
const API_PORT = Number(process.env.LOCAL_API_PORT ?? 3100);
const WEB_ORIGINS = ['http://127.0.0.1:5173', 'http://localhost:5173'];

/** Deletes a directory only if it is a direct child of the temp dir created by this tool. */
export function removeOwnTempDir(dir) {
  const absolute = resolve(dir);
  if (
    dirname(absolute) === resolve(tmpdir()) &&
    basename(absolute).startsWith(TEMP_PREFIX)
  ) {
    rmSync(absolute, { recursive: true, force: true });
  }
}

/** Fail closed: only the loopback cluster started by this process is acceptable. */
function assertDisposableTarget(rawUrl, expected) {
  const url = new URL(rawUrl);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (
    url.protocol !== 'postgresql:' ||
    url.hostname !== '127.0.0.1' ||
    Number(url.port) !== expected.port ||
    [5432, 6543].includes(expected.port) ||
    decodeURIComponent(url.username) !== OWNER_USER ||
    url.search !== '' ||
    !database.startsWith(DB_PREFIX) ||
    database !== expected.database
  ) {
    throw new Error('Refusing to continue: not the disposable local database.');
  }
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

const random = (bytes) => randomBytes(bytes).toString('base64url');

async function waitForHealth(url, child) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error('The API process exited early.');
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('The API did not become healthy in time.');
}

export async function main() {
  if (existsSync(STATE_FILE)) {
    throw new Error(
      'A local integration state file exists. Run "npm run local:integration:stop" first.',
    );
  }
  if (!existsSync(join(API_ROOT, 'dist', 'main.js'))) {
    throw new Error('dist/main.js is missing. Run "npm run build" in apps/api first.');
  }

  const rootDir = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  const dataDir = join(rootDir, 'data');
  const adminPassword = random(16);
  const ownerPassword = random(16);
  const dbPort = await freePort();
  const database = `${DB_PREFIX}${randomBytes(6).toString('hex')}`;
  const server = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: ADMIN_USER,
    password: adminPassword,
    port: dbPort,
    persistent: false,
    onLog: () => undefined,
    onError: () => undefined,
  });

  let started = false;
  let api = null;
  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    if (api && api.exitCode === null) api.kill();
    try {
      if (started) await server.stop();
    } catch {
      const pidFile = join(dataDir, 'postmaster.pid');
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, 'utf8').split(/\r?\n/)[0]);
        if (Number.isInteger(pid) && pid > 0) {
          spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
        }
      }
    }
    removeOwnTempDir(rootDir);
    rmSync(STATE_FILE, { force: true });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
    process.on(signal, () => void cleanup().finally(() => process.exit(0)));
  }

  try {
    await server.initialise();
    await server.start();
    started = true;

    const postmasterPid = Number(
      readFileSync(join(dataDir, 'postmaster.pid'), 'utf8').split(/\r?\n/)[0],
    );
    const admin = new pg.Client({
      host: '127.0.0.1',
      port: dbPort,
      user: ADMIN_USER,
      password: adminPassword,
      database: 'postgres',
    });
    await admin.connect();
    try {
      // Supabase-compatible roles so the real hardening migration behaves as in hosted use.
      await admin.query(
        `CREATE ROLE anon NOLOGIN;
         CREATE ROLE authenticated NOLOGIN;
         CREATE ROLE service_role NOLOGIN BYPASSRLS;
         CREATE ROLE ${OWNER_USER} LOGIN PASSWORD '${ownerPassword}'`,
      );
      await admin.query(`CREATE DATABASE ${database} OWNER ${OWNER_USER}`);
    } finally {
      await admin.end();
    }

    const ownerUrl = `postgresql://${OWNER_USER}:${ownerPassword}@127.0.0.1:${dbPort}/${database}`;
    assertDisposableTarget(ownerUrl, { port: dbPort, database });

    const owner = new pg.Client({ connectionString: ownerUrl });
    await owner.connect();
    const accounts = [];
    try {
      const migrationsDir = join(API_ROOT, 'prisma', 'migrations');
      const directories = readdirSync(migrationsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      for (const directory of directories) {
        await owner.query(readFileSync(join(migrationsDir, directory, 'migration.sql'), 'utf8'));
      }

      // Synthetic catalog for the disposable database only (hosted seeding uses the guarded CLI).
      const { WORKFLOW_COMPONENT_DEFINITION_SEEDS } = await import(
        pathToFileURL(
          join(API_ROOT, 'dist', 'database', 'seed', 'workflow-component-definitions.data.js'),
        ).href
      );
      for (const seed of WORKFLOW_COMPONENT_DEFINITION_SEEDS) {
        await owner.query(
          `INSERT INTO workflow_component_definitions
             (key, version, display_name, description, settings_schema, is_active, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, now())`,
          [
            seed.key,
            seed.version,
            seed.displayName,
            seed.description,
            JSON.stringify(seed.settingsSchema),
            seed.isActive,
          ],
        );
      }

      const hasher = new PasswordHasher({ logN: 10, r: 8, p: 1 });
      const university = async (code, name) =>
        (
          await owner.query(
            'INSERT INTO universities (code, name, is_active, updated_at) VALUES ($1, $2, true, now()) RETURNING id',
            [code, name],
          )
        ).rows[0].id;
      const uniA = await university('local-a', 'Synthetic University A');
      const uniB = await university('local-b', 'Synthetic University B');
      const fixtures = [
        ['platform.admin', 'PLATFORM_ADMIN', null, 'Synthetic Platform Admin', false],
        ['admin.a', 'UNIVERSITY_ADMIN', uniA, 'Synthetic Admin A', false],
        ['lecturer.a', 'LECTURER', uniA, 'Synthetic Lecturer A', false],
        ['student.a', 'STUDENT', uniA, 'Synthetic Student A', false],
        ['student.a2', 'STUDENT', uniA, 'Synthetic Student A2', false],
        ['student.a3', 'STUDENT', uniA, 'Synthetic Student A3', false],
        ['admin.b', 'UNIVERSITY_ADMIN', uniB, 'Synthetic Admin B', false],
        ['student.b', 'STUDENT', uniB, 'Synthetic Student B', false],
        ['newlecturer.a', 'LECTURER', uniA, 'Synthetic New Lecturer A', true],
        ['longname.a', 'STUDENT', uniA, 'Synthetic Nguyen Thi Phuong Thao Anh Minh Tran Van Bao Long Extremely Long Name', false],
        ['longname.reset.a', 'STUDENT', uniA, 'Synthetic Nguyen Thi Phuong Thao Anh Minh Tran Van Bao Long Extremely Long Name', true],
      ];
      for (const [local, role, universityId, fullName, mustChange] of fixtures) {
        const password = `local-${random(18)}`;
        const email = `${local}@example.test`;
        await owner.query(
          `INSERT INTO users (role, university_id, email, full_name, password_hash, is_active,
                              must_change_password, updated_at)
           VALUES ($1::user_role, $2, $3, $4, $5, true, $6, now())`,
          [role, universityId, email, fullName, await hasher.hash(password), mustChange],
        );
        accounts.push({
          email,
          role,
          university: universityId === null ? null : universityId === uniA ? 'A' : 'B',
          mustChangePassword: mustChange,
          password,
        });
      }
    } finally {
      await owner.end();
    }

    // Minimal environment: nothing from the caller's shell or any .env file is inherited.
    const env = {
      NODE_ENV: 'development',
      PORT: String(API_PORT),
      DATABASE_URL: ownerUrl,
      FRONTEND_URL: WEB_ORIGINS.join(','),
      DOCUMENT_STORAGE_DIR: join(rootDir, 'documents'),
      ...(process.env.DOCUMENT_MAX_UPLOAD_MIB
        ? { DOCUMENT_MAX_UPLOAD_MIB: process.env.DOCUMENT_MAX_UPLOAD_MIB }
        : {}),
      AUTH_JWT_SECRET: random(48),
      AUTH_JWT_ISSUER: 'https://auth.local-integration.invalid',
      AUTH_JWT_AUDIENCE: 'gpmp-local-integration',
      SystemRoot: process.env.SystemRoot ?? '',
      PATH: process.env.PATH ?? '',
    };
    api = spawn(process.execPath, [join(API_ROOT, 'dist', 'main.js')], {
      cwd: API_ROOT,
      env,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    api.on('exit', () => void cleanup().finally(() => process.exit(1)));
    await waitForHealth(`http://127.0.0.1:${API_PORT}/api/v1/health`, api);

    const credentialsFile = join(rootDir, 'credentials.json');
    writeFileSync(credentialsFile, JSON.stringify(accounts, null, 2));
    writeFileSync(
      STATE_FILE,
      JSON.stringify({
        launcherPid: process.pid,
        apiPid: api.pid,
        postmasterPid,
        rootDir,
        credentialsFile,
        apiPort: API_PORT,
      }),
    );

    console.log(`Local API: http://127.0.0.1:${API_PORT} (disposable database, loopback port ${dbPort})`);
    console.log(`Synthetic credentials (deleted on stop): ${credentialsFile}`);
    for (const a of accounts) {
      console.log(
        `  ${a.role.padEnd(17)} ${a.email}${a.university ? `  university ${a.university}` : ''}${a.mustChangePassword ? '  (must change password)' : ''}`,
      );
    }
    console.log('Press Ctrl+C to stop the API and delete the database.');
    await new Promise(() => undefined);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Startup failed.');
    await cleanup();
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

