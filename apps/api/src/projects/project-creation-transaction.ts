import { ServiceUnavailableException } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';

const START_TIMEOUT_MS = 2_000;
const TRANSACTION_TIMEOUT_MS = 15_000;
// The winning Production approval took 8.549 s end to end.
const RETRY_WINDOW_MS = 12_000;

class ProjectLockUnavailable extends Error {}

function isLockUnavailable(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2010'
  ) {
    return false;
  }
  const adapter = error.meta?.driverAdapterError;
  if (typeof adapter === 'object' && adapter !== null && 'cause' in adapter) {
    const cause = adapter.cause;
    if (
      typeof cause === 'object' &&
      cause !== null &&
      'originalCode' in cause
    ) {
      return cause.originalCode === '55P03';
    }
  }
  return error.meta?.code === '55P03';
}

/** Only SQLSTATE 55P03 from an explicit NOWAIT lock is safe to retry here. */
export async function lockProjectCreationRows<T>(
  tx: Prisma.TransactionClient,
  query: Prisma.Sql,
): Promise<T> {
  try {
    return await tx.$queryRaw<T>(query);
  } catch (error) {
    if (isLockUnavailable(error)) {
      throw new ProjectLockUnavailable();
    }
    throw error;
  }
}

/**
 * Reopen a rolled-back attempt in a new transaction so the eligibility read
 * sees the latest committed state. Release the connection between attempts.
 */
export async function createProjectTransaction<T>(
  client: PrismaClient,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const deadline = performance.now() + RETRY_WINDOW_MS;
  let backoff = 100;
  while (true) {
    let started = false;
    try {
      return await client.$transaction(
        (tx) => {
          started = true;
          return work(tx);
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: Math.min(
            START_TIMEOUT_MS,
            Math.max(1, Math.ceil(deadline - performance.now())),
          ),
          timeout: TRANSACTION_TIMEOUT_MS,
        },
      );
    } catch (error) {
      const startTimedOut =
        !started &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2024' || error.code === 'P2028');
      if (!(error instanceof ProjectLockUnavailable) && !startTimedOut) {
        throw error;
      }
      // A busy lock/connection proves nothing about academic eligibility.
      if (deadline - performance.now() <= backoff) {
        throw new ServiceUnavailableException();
      }
      await delay(backoff);
      backoff = Math.min(backoff * 2, 500);
    }
  }
}
