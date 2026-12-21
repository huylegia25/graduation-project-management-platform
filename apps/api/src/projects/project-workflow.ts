import { NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  scopeToUniversity,
  type TenantContext,
} from '../authorization/index.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import { academicDate } from '../common/academic-calendar.js';
import type { WorkflowSnapshotSource } from '../workflow/workflow-configuration.service.js';

export type Client = Prisma.TransactionClient;

export const TOPIC_REGISTRATION = 'TOPIC_REGISTRATION';

export interface TopicRegistrationRules {
  enabled: boolean;
  lecturerApprovalRequired: boolean;
  requireLecturerPreference: boolean;
}

/** Effective Topic Registration rules of one workflow version (pinned or snapshotted). */
export function topicRules(
  components: readonly { key: string; enabled: boolean; settings: unknown }[],
): TopicRegistrationRules {
  const component = components.find((c) => c.key === TOPIC_REGISTRATION);
  const settings = (component?.settings ?? {}) as Record<string, unknown>;
  return {
    enabled: component?.enabled === true,
    lecturerApprovalRequired: settings.lecturerApprovalRequired === true,
    requireLecturerPreference: settings.requireLecturerPreference === true,
  };
}

/** Closed terms accept no registration or project changes (term must exist in the tenant). */
export async function assertTermOpen(
  client: Client,
  tenant: TenantContext,
  termId: string,
  checkExpiry = false,
): Promise<void> {
  const [term] = await client.$queryRaw<{ status: string; endDate: string }[]>`
    SELECT "status", to_char("end_date", 'YYYY-MM-DD') AS "endDate" FROM "academic_terms"
     WHERE "id" = ${termId}::uuid AND "university_id" = ${tenant.universityId}::uuid
       FOR SHARE`;
  if (!term) {
    throw new NotFoundException();
  }
  if (term.status === 'CLOSED') {
    throw new CodedConflictException(ERROR_CODES.TERM_CLOSED);
  }
  if (checkExpiry && term.endDate < academicDate().toISOString().slice(0, 10)) {
    throw new CodedConflictException(ERROR_CODES.TERM_EXPIRED);
  }
}

/** Active user of the given role in the tenant, otherwise 404 (ids are never trusted). */
export async function assertActiveUser(
  client: Client,
  tenant: TenantContext,
  id: string,
  role: 'LECTURER' | 'STUDENT',
): Promise<void> {
  const user = await client.user.findFirst({
    where: scopeToUniversity(tenant, { id, role, isActive: true }),
    select: { id: true },
  });
  if (!user) {
    throw new NotFoundException();
  }
}

/** Copies the workflow version into the project's immutable snapshot rows. */
export async function createSnapshot(
  client: Client,
  project: { id: string; universityId: string; academicTermId: string },
  source: WorkflowSnapshotSource,
): Promise<void> {
  await client.projectWorkflowSnapshot.create({
    data: {
      projectId: project.id,
      universityId: project.universityId,
      academicTermId: project.academicTermId,
      sourceConfigurationId: source.configurationId,
      configurationVersion: source.configurationVersion,
      configurationPublishedAt: source.publishedAt,
      components: {
        create: source.components.map((c) => ({
          componentKey: c.key,
          definitionVersion: c.definitionVersion,
          isEnabled: c.enabled,
          settings:
            c.settings === null || c.settings === undefined
              ? Prisma.DbNull
              : (c.settings as Prisma.InputJsonValue),
        })),
      },
    },
  });
}
