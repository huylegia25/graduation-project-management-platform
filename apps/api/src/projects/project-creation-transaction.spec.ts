import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import {
  createProjectTransaction,
  lockProjectCreationRows,
} from './project-creation-transaction.js';

const prismaError = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('Test transaction failure', {
    code,
    clientVersion: 'test',
    meta,
  });

describe('project creation transaction retry', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reruns the eligibility check in a fresh transaction after a NOWAIT failure', async () => {
    const firstLock = vi.fn().mockRejectedValue(
      prismaError('P2010', {
        driverAdapterError: { cause: { originalCode: '55P03' } },
      }),
    );
    const secondLock = vi.fn().mockResolvedValue([]);
    const first = {
      $queryRaw: firstLock,
    } as unknown as Prisma.TransactionClient;
    const second = {
      $queryRaw: secondLock,
    } as unknown as Prisma.TransactionClient;
    const transaction = vi
      .fn<
        (work: (tx: Prisma.TransactionClient) => Promise<void>) => Promise<void>
      >()
      .mockImplementationOnce((work) => work(first))
      .mockImplementationOnce((work) => work(second));
    const client = { $transaction: transaction } as unknown as PrismaClient;
    const conflict = new ConflictException();
    const eligibility = vi.fn().mockRejectedValue(conflict);
    await expect(
      createProjectTransaction(client, async (tx) => {
        await lockProjectCreationRows(
          tx,
          Prisma.sql`SELECT 1 FOR UPDATE NOWAIT`,
        );
        await eligibility();
      }),
    ).rejects.toBe(conflict);
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(eligibility).toHaveBeenCalledTimes(1);
  });

  it('retries a start timeout, but never replays a P2028 after the callback starts', async () => {
    const startTimeout = prismaError('P2028');
    const executionTimeout = prismaError('P2028');
    const tx = {} as Prisma.TransactionClient;
    const transaction = vi
      .fn<
        (work: (tx: Prisma.TransactionClient) => Promise<void>) => Promise<void>
      >()
      .mockRejectedValueOnce(startTimeout)
      .mockImplementationOnce((work) => work(tx));
    const client = { $transaction: transaction } as unknown as PrismaClient;
    const work = vi.fn().mockRejectedValue(executionTimeout);
    await expect(createProjectTransaction(client, work)).rejects.toBe(
      executionTimeout,
    );
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('returns availability failure, never eligibility failure, when the retry window expires', async () => {
    vi.spyOn(performance, 'now')
      .mockReturnValue(13_000)
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0);
    const transaction = vi.fn().mockRejectedValue(prismaError('P2028'));
    const client = { $transaction: transaction } as unknown as PrismaClient;
    await expect(
      createProjectTransaction(client, vi.fn()),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
