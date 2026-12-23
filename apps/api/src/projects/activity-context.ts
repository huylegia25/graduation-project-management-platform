import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { scopeToUniversity, type Actor } from '../authorization/index.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import { graduatedStudentIds, isTerminalProject } from './eligibility.js';
import type { Client } from './project-workflow.js';

export const PROGRESS_REPORTING = 'PROGRESS_REPORTING';
export const FINAL_DOCUMENT_SUBMISSION = 'FINAL_DOCUMENT_SUBMISSION';

/** Injectable time source so schedule rules can be tested deterministically. */
export const ACTIVITY_CLOCK = Symbol('ACTIVITY_CLOCK');
export type ActivityClock = () => Date;

export interface ActivityContext {
  projectId: string;
  universityId: string;
  academicTermId: string;
  projectStatus: string;
  termStatus: string;
  projectCreatedAt: Date;
  termStart: Date;
  termEnd: Date;
  /** Moment the project's immutable workflow snapshot was created (schedule anchor). */
  snapshotCreatedAt: Date;
  /** Settings of the component, read from the project snapshot only. */
  settings: unknown;
  isActiveStudent: boolean;
  isSupervisor: boolean;
  /** The calling student already completed a graduation project (read-only for them). */
  isGraduated: boolean;
}

/** Projects the caller may see: members, supervisors, or any project of the tenant for the admin. */
export function visibleProjectWhere(
  actor: Actor,
  extra: Prisma.ProjectWhereInput,
): Prisma.ProjectWhereInput {
  const where = scopeToUniversity(actor.tenant, extra);
  if (actor.role === 'STUDENT') {
    return { ...where, students: { some: { studentId: actor.userId } } };
  }
  if (actor.role === 'LECTURER') {
    return { ...where, supervisors: { some: { lecturerId: actor.userId } } };
  }
  return where;
}

/**
 * Loads a project the caller may access together with the component of its immutable
 * workflow snapshot. A project outside the caller's scope is 404; a component that is
 * disabled (or missing) in the snapshot is 409 COMPONENT_DISABLED for every operation.
 */
export async function loadActivity(
  client: Client,
  actor: Actor,
  projectId: string,
  componentKey: string,
): Promise<ActivityContext> {
  const project = await client.project.findFirst({
    where: visibleProjectWhere(actor, { id: projectId }),
    select: {
      id: true,
      universityId: true,
      academicTermId: true,
      status: true,
      createdAt: true,
      term: { select: { status: true, startDate: true, endDate: true } },
      students: { where: { isActive: true }, select: { studentId: true } },
      supervisors: { select: { lecturerId: true } },
      snapshots: {
        select: {
          createdAt: true,
          components: { where: { componentKey } },
        },
      },
    },
  });
  if (!project) {
    throw new NotFoundException();
  }
  const snapshot = project.snapshots[0];
  const component = snapshot?.components[0];
  if (!snapshot || !component || !component.isEnabled) {
    throw new CodedConflictException(ERROR_CODES.COMPONENT_DISABLED);
  }
  const isGraduated =
    actor.role === 'STUDENT' &&
    (await graduatedStudentIds(client, [actor.userId])).size > 0;
  return {
    projectId: project.id,
    universityId: project.universityId,
    academicTermId: project.academicTermId,
    projectStatus: project.status,
    termStatus: project.term.status,
    projectCreatedAt: project.createdAt,
    termStart: project.term.startDate,
    termEnd: project.term.endDate,
    snapshotCreatedAt: snapshot.createdAt,
    settings: component.settings,
    isActiveStudent: project.students.some((s) => s.studentId === actor.userId),
    isSupervisor: project.supervisors.some(
      (s) => s.lecturerId === actor.userId,
    ),
    isGraduated,
  };
}

/**
 * COMPLETED and CANCELLED projects, CLOSED terms and graduated students accept no new
 * submissions or confirmations (reads stay allowed).
 */
export function isMutable(context: ActivityContext): boolean {
  return (
    !isTerminalProject(context.projectStatus) &&
    context.termStatus !== 'CLOSED' &&
    !context.isGraduated
  );
}

export function assertMutable(context: ActivityContext): void {
  if (isTerminalProject(context.projectStatus)) {
    throw new CodedConflictException(ERROR_CODES.PROJECT_READ_ONLY);
  }
  if (context.isGraduated) {
    throw new CodedConflictException(ERROR_CODES.STUDENT_GRADUATED);
  }
  if (context.termStatus === 'CLOSED') {
    throw new CodedConflictException(ERROR_CODES.TERM_CLOSED);
  }
}

/** Serializes concurrent submissions and reviews of one project. */
export async function lockProject(
  client: Client,
  actor: Actor,
  projectId: string,
): Promise<void> {
  const locked = await client.$queryRaw<{ status: string }[]>`
    SELECT "status" FROM "projects"
     WHERE "id" = ${projectId}::uuid AND "university_id" = ${actor.tenant.universityId}::uuid
       FOR UPDATE`;
  if (!locked[0]) {
    throw new NotFoundException();
  }
  if (isTerminalProject(locked[0].status)) {
    throw new CodedConflictException(ERROR_CODES.PROJECT_READ_ONLY);
  }
}
