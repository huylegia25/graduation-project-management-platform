import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { SeedDatabase } from './seed-workflow-component-definitions.js';

export const SEED_LOCK_NAME = 'workflow_component_definitions_seed';

/** Adapts a PrismaClient to the transaction interface used by the seed core. */
export function createPrismaSeedDatabase(prisma: PrismaClient): SeedDatabase {
  return {
    transaction: (work) =>
      prisma.$transaction(
        (tx) =>
          work({
            beginReadOnly: async () => {
              await tx.$executeRaw`SET TRANSACTION READ ONLY`;
            },
            // The cast is required: Prisma cannot deserialize the void result (P2010).
            acquireLock: async () => {
              await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${SEED_LOCK_NAME}::text)::bigint)::text AS lock_result`;
            },
            findByKey: (key) =>
              tx.workflowComponentDefinition.findMany({
                where: { key },
                select: {
                  version: true,
                  displayName: true,
                  description: true,
                  settingsSchema: true,
                  isActive: true,
                },
              }),
            create: async (definition) => {
              await tx.workflowComponentDefinition.create({
                data: {
                  key: definition.key,
                  version: definition.version,
                  displayName: definition.displayName,
                  description: definition.description,
                  isActive: definition.isActive,
                  settingsSchema:
                    definition.settingsSchema as Prisma.InputJsonObject,
                },
              });
            },
          }),
        { maxWait: 10_000, timeout: 30_000 },
      ),
  };
}
