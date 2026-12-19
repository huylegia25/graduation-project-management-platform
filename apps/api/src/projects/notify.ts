import type { Actor } from '../authorization/index.js';
import type { Client } from './project-workflow.js';

/** Write alongside the domain event so a failed transition never sends a notice. */
export async function notify(
  tx: Client,
  actor: Actor,
  recipients: string[],
  subject: string,
  message: string,
): Promise<void> {
  const recipientIds = [...new Set(recipients)].filter(
    (id) => id !== actor.userId,
  );
  if (recipientIds.length === 0) return;
  await tx.notification.createMany({
    data: recipientIds.map((recipientId) => ({
      universityId: actor.tenant.universityId,
      recipientId,
      subject,
      message,
    })),
  });
}

export async function notifyProject(
  tx: Client,
  actor: Actor,
  projectId: string,
  message: string,
  includeSupervisors = false,
): Promise<void> {
  const project = await tx.project.findUniqueOrThrow({
    where: { id: projectId, universityId: actor.tenant.universityId },
    select: {
      title: true,
      students: { where: { isActive: true }, select: { studentId: true } },
      supervisors: includeSupervisors && { select: { lecturerId: true } },
    },
  });
  const recipients = [
    ...project.students.map(({ studentId }) => studentId),
    ...(project.supervisors ?? []).map(({ lecturerId }) => lecturerId),
  ];
  await notify(tx, actor, recipients, project.title, message);
}
