import { NotFoundException } from '@nestjs/common';
import {
  scopeToUniversity,
  type TenantContext,
} from '../authorization/index.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import type { Client } from './project-workflow.js';

/** Registration states in which a request still claims its members' term. */
export const OPEN_REGISTRATION_STATUSES = [
  'PENDING',
  'REVISION_REQUESTED',
] as const;

/** Project states that accept no further academic submissions or progression. */
export const TERMINAL_PROJECT_STATUSES = ['COMPLETED', 'CANCELLED'] as const;

export const isTerminalProject = (status: string): boolean =>
  (TERMINAL_PROJECT_STATUSES as readonly string[]).includes(status);

/** A student who took part in a COMPLETED project may never start another one. */
export async function graduatedStudentIds(
  client: Client,
  studentIds: readonly string[],
): Promise<Set<string>> {
  if (studentIds.length === 0) {
    return new Set();
  }
  const rows = await client.projectStudent.findMany({
    where: {
      studentId: { in: [...studentIds] },
      project: { status: 'COMPLETED' },
    },
    select: { studentId: true },
  });
  return new Set(rows.map((r) => r.studentId));
}

export async function lockEligibleStudents(
  client: Client,
  tenant: TenantContext,
  studentIds: readonly string[],
): Promise<string[]> {
  const ids = [...new Set(studentIds)].sort();
  const locked = await client.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "users"
     WHERE "id" = ANY(${ids}::uuid[])
       AND "university_id" = ${tenant.universityId}::uuid
       AND "role" = 'STUDENT' AND "is_active"
     ORDER BY "id" FOR UPDATE`;
  if (locked.length !== ids.length) {
    throw new NotFoundException();
  }
  if ((await graduatedStudentIds(client, ids)).size > 0) {
    throw new CodedConflictException(ERROR_CODES.STUDENT_GRADUATED);
  }
  return ids;
}

/**
 * Single eligibility check for starting a graduation project (registration submit,
 * resubmit, approval and direct creation). Rows of the students are locked in id order so
 * concurrent operations on the same students are serialized. Every id must be an active
 * student of the tenant (otherwise 404, ids are never trusted).
 */
export async function assertStudentsEligible(
  client: Client,
  tenant: TenantContext,
  studentIds: readonly string[],
  termId: string,
  options: {
    excludeRequestId?: string;
    checkProjectsAcrossTerms?: boolean;
    crossTermRegistrationStudentIds?: readonly string[];
  } = {},
): Promise<void> {
  const ids = await lockEligibleStudents(client, tenant, studentIds);
  const project = await client.projectStudent.findFirst({
    where: {
      studentId: { in: ids },
      universityId: tenant.universityId,
      isActive: true,
      OR: [
        { academicTermId: termId },
        ...(options.checkProjectsAcrossTerms
          ? [{ project: { status: 'IN_PROGRESS' as const } }]
          : []),
      ],
    },
    select: { projectId: true },
  });
  if (project) {
    throw new CodedConflictException(ERROR_CODES.STUDENT_ALREADY_HAS_PROJECT);
  }
  const claim = await client.registrationMember.findFirst({
    where: {
      universityId: tenant.universityId,
      isActive: true,
      OR: [
        { academicTermId: termId, studentId: { in: ids } },
        {
          status: 'CONFIRMED',
          studentId: {
            in: [...(options.crossTermRegistrationStudentIds ?? [])],
          },
          request: { status: { in: [...OPEN_REGISTRATION_STATUSES] } },
        },
      ],
      ...(options.excludeRequestId
        ? { requestId: { not: options.excludeRequestId } }
        : {}),
    },
    select: { requestId: true },
  });
  if (claim) {
    throw new CodedConflictException(ERROR_CODES.OPEN_REGISTRATION_EXISTS);
  }
}

/**
 * Lifecycle guard for later workflow activities (progress reports, documents, completion):
 * a COMPLETED or CANCELLED project is read-only. The project must belong to the tenant.
 */
export async function assertProjectActive(
  client: Client,
  tenant: TenantContext,
  projectId: string,
): Promise<void> {
  const project = await client.project.findFirst({
    where: scopeToUniversity(tenant, { id: projectId }),
    select: { status: true },
  });
  if (!project) {
    throw new NotFoundException();
  }
  if (isTerminalProject(project.status)) {
    throw new CodedConflictException(ERROR_CODES.PROJECT_READ_ONLY);
  }
}
