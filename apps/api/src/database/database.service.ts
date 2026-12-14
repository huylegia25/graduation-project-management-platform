import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import {
  DatabaseNotConfiguredError,
  resolveSsl,
  stripSslParams,
} from './database-ssl.js';

// Worst case for one check is a connect timeout plus a query timeout (~6 s).
const TIMEOUT_MS = 3000;

/**
 * Lazy owner of the application's single PrismaClient.
 *
 * The client (and the pg pool inside its driver adapter) is created on first
 * use, never at startup, so the application boots without DATABASE_URL (for
 * example in Production). It is created synchronously, so concurrent first
 * callers cannot create two clients, and it is reused for the lifetime of the
 * instance. The pool is limited to one connection per instance, which suits
 * serverless execution behind the Supabase transaction pooler.
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private client?: PrismaClient;

  /** Returns the shared client. Throws when DATABASE_URL is not configured. */
  getClient(): PrismaClient {
    if (this.client) {
      return this.client;
    }

    const connectionString = process.env.DATABASE_URL?.trim();
    if (!connectionString) {
      throw new DatabaseNotConfiguredError();
    }

    // Idle-client errors must not crash the process or leak details to logs.
    const onError = (error: NodeJS.ErrnoException) => {
      this.logger.warn(
        `Database client error (code: ${error.code ?? 'unknown'}).`,
      );
    };

    const adapter = new PrismaPg(
      {
        connectionString: stripSslParams(connectionString),
        ssl: resolveSsl(connectionString),
        max: 1,
        connectionTimeoutMillis: TIMEOUT_MS,
        idleTimeoutMillis: 10_000,
        query_timeout: TIMEOUT_MS,
        statement_timeout: TIMEOUT_MS,
        allowExitOnIdle: true,
      },
      { onPoolError: onError, onConnectionError: onError },
    );

    this.client = new PrismaClient({ adapter });
    return this.client;
  }

  /** Runs SELECT 1. Throws when the database is not configured or unreachable. */
  async ping(): Promise<void> {
    const rows = await this.getClient().$queryRaw<
      { ok: number | bigint }[]
    >`SELECT 1 AS ok`;
    if (Number(rows[0]?.ok) !== 1) {
      throw new Error('Unexpected connectivity check result.');
    }
  }

  async onModuleDestroy(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    await client?.$disconnect();
  }
}
