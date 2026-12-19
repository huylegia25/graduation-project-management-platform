import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import {
  BOOTSTRAP_LOCK_NAME,
  BootstrapError,
  type BootstrapStore,
} from './bootstrap-platform-admin.js';

/** Adapts a PrismaClient to the bootstrap store. */
export function createPrismaBootstrapStore(
  prisma: PrismaClient,
): BootstrapStore {
  return {
    countPlatformAdmins: () =>
      prisma.user.count({ where: { role: 'PLATFORM_ADMIN' } }),
    transaction: (work) =>
      prisma.$transaction(
        (tx) =>
          work({
            // The cast is required: Prisma cannot deserialize the void result (P2010).
            acquireLock: async () => {
              await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${BOOTSTRAP_LOCK_NAME}::text)::bigint)::text AS lock_result`;
            },
            countPlatformAdmins: () =>
              tx.user.count({ where: { role: 'PLATFORM_ADMIN' } }),
            createPlatformAdmin: async (admin) => {
              try {
                const created = await tx.user.create({
                  data: {
                    email: admin.email,
                    fullName: admin.fullName,
                    passwordHash: admin.passwordHash,
                    role: 'PLATFORM_ADMIN',
                    universityId: null,
                    isActive: true,
                    mustChangePassword: true,
                  },
                  select: { id: true },
                });
                return created.id;
              } catch (error) {
                if (
                  error instanceof Prisma.PrismaClientKnownRequestError &&
                  error.code === 'P2002'
                ) {
                  throw new BootstrapError(
                    'EMAIL_TAKEN',
                    'The email address is already in use.',
                  );
                }
                throw error;
              }
            },
          }),
        { maxWait: 10_000, timeout: 30_000 },
      ),
  };
}
