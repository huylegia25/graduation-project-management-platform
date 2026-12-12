import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import {
  DatabaseNotConfiguredError,
  resolveSsl,
  stripSslParams,
} from './database-ssl.js';

// Worst case for one check is a connect timeout plus a query timeout (~6 s).
const TIMEOUT_MS = 3000;

/**
 * Minimal runtime database access for Milestone 0 connectivity checks.
 * The pool is created lazily and kept to one connection per instance, which
 * suits serverless execution behind the Supabase transaction pooler.
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private pool?: pg.Pool;

  /** Runs SELECT 1. Throws when the database is not configured or unreachable. */
  async ping(): Promise<void> {
    const result = await this.getPool().query('SELECT 1 AS ok');
    if (result.rows[0]?.ok !== 1) {
      throw new Error('Unexpected connectivity check result.');
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
    this.pool = undefined;
  }

  private getPool(): pg.Pool {
    if (this.pool) {
      return this.pool;
    }

    const connectionString = process.env.DATABASE_URL?.trim();
    if (!connectionString) {
      throw new DatabaseNotConfiguredError();
    }

    const pool = new pg.Pool({
      connectionString: stripSslParams(connectionString),
      ssl: resolveSsl(connectionString),
      max: 1,
      connectionTimeoutMillis: TIMEOUT_MS,
      idleTimeoutMillis: 10_000,
      query_timeout: TIMEOUT_MS,
      statement_timeout: TIMEOUT_MS,
      allowExitOnIdle: true,
    });
    // Idle-client errors must not crash the process or leak details to logs.
    pool.on('error', (error: NodeJS.ErrnoException) => {
      this.logger.warn(
        `Idle database client error (code: ${error.code ?? 'unknown'}).`,
      );
    });

    this.pool = pool;
    return pool;
  }
}
