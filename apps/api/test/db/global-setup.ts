import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import {
  ADMIN_USER,
  OWNER_PASSWORD,
  OWNER_USER,
  TEMP_DIR_PREFIX,
  type ClusterInfo,
} from './cluster-info.js';

declare module 'vitest' {
  export interface ProvidedContext {
    pgCluster: ClusterInfo;
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address
          ? resolvePort(address.port)
          : reject(new Error('No port allocated.')),
      );
    });
  });
}

/** Deletes a directory only if the harness created it. */
function removeOwnTempDir(dir: string): void {
  const absolute = resolve(dir);
  if (
    dirname(absolute) === resolve(tmpdir()) &&
    basename(absolute).startsWith(TEMP_DIR_PREFIX)
  ) {
    rmSync(absolute, { recursive: true, force: true });
  }
}

/** Starts a disposable PostgreSQL cluster owned exclusively by this run. */
export default async function setup(project: TestProject) {
  const rootDir = mkdtempSync(join(tmpdir(), TEMP_DIR_PREFIX));
  const dataDir = join(rootDir, 'data');
  const adminPassword = randomBytes(16).toString('hex');
  const port = await freePort();

  const server = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: ADMIN_USER,
    password: adminPassword,
    port,
    persistent: false,
    onLog: () => undefined,
    onError: () => undefined,
  });

  let started = false;
  const teardown = async () => {
    try {
      if (started) {
        await server.stop();
      }
    } catch {
      // Fallback: only the postmaster recorded in OUR data directory.
      const pidFile = join(dataDir, 'postmaster.pid');
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, 'utf8').split(/\r?\n/)[0]);
        if (Number.isInteger(pid) && pid > 0) {
          try {
            process.kill(pid);
          } catch {
            // Already gone.
          }
        }
      }
    } finally {
      removeOwnTempDir(rootDir);
    }
  };

  try {
    await server.initialise();
    await server.start();
    started = true;

    // Supabase-compatible roles. service_role bypasses RLS like in Supabase.
    const admin = new pg.Client({
      host: '127.0.0.1',
      port,
      user: ADMIN_USER,
      password: adminPassword,
      database: 'postgres',
    });
    await admin.connect();
    try {
      await admin.query(
        `CREATE ROLE anon NOLOGIN;
         CREATE ROLE authenticated NOLOGIN;
         CREATE ROLE service_role NOLOGIN BYPASSRLS;
         CREATE ROLE ${OWNER_USER} LOGIN PASSWORD '${OWNER_PASSWORD}'`,
      );
    } finally {
      await admin.end();
    }
  } catch (error) {
    await teardown();
    throw error;
  }

  project.provide('pgCluster', {
    host: '127.0.0.1',
    port,
    adminPassword,
    dataDir: resolve(dataDir),
  });

  return teardown;
}
