import { NotFoundException } from '@nestjs/common';
import {
  scopeToUniversity,
  type TenantContext,
} from '../authorization/index.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import { Prisma } from '../generated/prisma/client.js';
import { lockProjectCreationRows } from './project-creation-transaction.js';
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

async function lockStudents(
  client: Client,
  tenant: TenantContext,
  studentIds: readonly string[],
  nowait = false,
): Promise<string[]> {
  const ids = [...new Set(studentIds)].sort();
  const query = Prisma.sql`
    SELECT "id" FROM "users"
     WHERE "id" = ANY(${ids}::uuid[])
       AND "university_id" = ${tenant.universityId}::uuid
       AND "role" = 'STUDENT' AND "is_active"
     ORDER BY "id" FOR UPDATE ${nowait ? Prisma.sql`NOWAIT` : Prisma.empty}`;
  const locked = nowait
    ? await lockProjectCreationRows<{ id: string }[]>(client, query)
    : await client.$queryRaw<{ id: string }[]>(query);
  if (locked.length !== ids.length) {
    throw new NotFoundException();
  }
  return ids;
}

export async function lockEligibleStudents(
  client: Client,
  tenant: TenantContext,
  studentIds: readonly string[],
): Promise<string[]> {
  const ids = await lockStudents(client, tenant, studentIds);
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
    nowait?: boolean;
  } = {},
): Promise<void> {
  const ids = await lockStudents(client, tenant, studentIds, options.nowait);
  // Read after locking in a separate statement. A snapshot taken before waiting
  // on the student rows would not necessarily include the winner's project.
  const [eligibility] = await client.$queryRaw<
    { graduated: boolean; has_project: boolean; has_registration: boolean }[]
  >`
    SELECT
      COALESCE(bool_or(p.status = 'COMPLETED'), false) AS graduated,
      COALESCE(bool_or(
        s.is_active AND (s.academic_term_id = ${termId}::uuid
          OR (${options.checkProjectsAcrossTerms ?? false}::boolean AND p.status = 'IN_PROGRESS'))
      ), false) AS has_project,
      EXISTS (
        SELECT FROM registration_members m
        JOIN registration_requests r
          ON r.id = m.request_id AND r.university_id = m.university_id
        WHERE m.university_id = ${tenant.universityId}::uuid AND m.is_active
          AND m.request_id IS DISTINCT FROM ${options.excludeRequestId ?? null}::uuid
          AND (
            (m.student_id = ANY(${ids}::uuid[]) AND m.academic_term_id = ${termId}::uuid)
            OR (
              m.student_id = ANY(${options.crossTermRegistrationStudentIds ?? []}::uuid[])
              AND m.status = 'CONFIRMED'
              AND r.status::text = ANY(${[...OPEN_REGISTRATION_STATUSES]}::text[])
            )
          )
      ) AS has_registration
    FROM project_students s
    JOIN projects p ON p.id = s.project_id AND p.university_id = s.university_id
    WHERE s.university_id = ${tenant.universityId}::uuid AND s.student_id = ANY(${ids}::uuid[])
  `;
  if (eligibility.graduated) {
    throw new CodedConflictException(ERROR_CODES.STUDENT_GRADUATED);
  }
  if (eligibility.has_project) {
    throw new CodedConflictException(ERROR_CODES.STUDENT_ALREADY_HAS_PROJECT);
  }
  if (eligibility.has_registration) {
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
