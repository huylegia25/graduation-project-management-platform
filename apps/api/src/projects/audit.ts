import type { Actor } from '../authorization/index.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Client } from './project-workflow.js';

/** Appends one row to the audit trail; the row inherits the actor's university. */
export async function writeAudit(
  client: Client,
  actor: Actor,
  entry: {
    action: string;
    entityType: string;
    entityId: string;
    details?: Prisma.InputJsonValue;
  },
): Promise<void> {
  await client.auditLog.create({
    data: {
      universityId: actor.tenant.universityId,
      actorId: actor.userId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      ...(entry.details === undefined ? {} : { details: entry.details }),
    },
  });
}
