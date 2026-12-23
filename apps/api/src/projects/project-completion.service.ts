import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { Actor } from '../authorization/index.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import { ValidationFailedException } from '../common/validation.js';
import { DatabaseService } from '../database/database.service.js';
import { lockProject, visibleProjectWhere } from './activity-context.js';
import { writeAudit } from './audit.js';
import { notifyProject } from './notify.js';
import {
  academicWorkRequirements,
  completionRules,
  confirmationPrerequisites,
  evaluateCompletion,
  type CompletionRules,
  type Requirement,
} from './completion-rules.js';
import type { RecordEvaluationDto } from './dto/activities.dto.js';
import {
  graduatedStudentIds,
  isTerminalProject,
  lockEligibleStudents,
} from './eligibility.js';
import type { Client } from './project-workflow.js';

/** Roles that may record evaluations and complete projects (provisional policy, OQ-012). */
export const EVALUATOR_ROLE = 'UNIVERSITY_ADMIN';
export const COMPLETION_ROLE = 'UNIVERSITY_ADMIN';

export interface EvaluationView {
  versionNumber: number;
  defenseDate: string;
  result: string;
  comments: string | null;
  recordedBy: { id: string; fullName: string };
  createdAt: Date;
}

export interface CompletionView {
  projectStatus: string;
  readOnly: boolean;
  completedAt: Date | null;
  completedBy: { id: string; fullName: string } | null;
  rules: CompletionRules;
  requirements: Requirement[];
  eligible: boolean;
  evaluation: EvaluationView | null;
  evaluationHistory: EvaluationView[];
  confirmations: {
    userId: string;
    fullName: string;
    role: 'STUDENT' | 'LECTURER';
    confirmedAt: Date | null;
  }[];
  canEvaluate: boolean;
  evaluationBlockedReason: string | null;
  canConfirm: boolean;
  confirmationBlockedReason: string | null;
  canComplete: boolean;
  /** The calling student has already graduated (completed another project). */
  graduated: boolean;
}

const evaluationInclude = {
  recordedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.ProjectEvaluationInclude;

const academicWorkSelect = {
  snapshots: {
    select: {
      components: {
        select: { componentKey: true, isEnabled: true, settings: true },
      },
    },
  },
  progressReports: { select: { status: true } },
  documents: {
    orderBy: { versionNumber: 'desc' },
    take: 1,
    select: { status: true },
  },
} satisfies Prisma.ProjectSelect;

function academicWork(
  project: Prisma.ProjectGetPayload<{ select: typeof academicWorkSelect }>,
) {
  return {
    components: (project.snapshots[0]?.components ?? []).map((c) => ({
      key: c.componentKey,
      enabled: c.isEnabled,
      settings: c.settings,
    })),
    reportStatuses: project.progressReports.map((r) => r.status),
    latestDocumentStatus: project.documents[0]?.status ?? null,
  };
}

const toEvaluation = (
  row: Prisma.ProjectEvaluationGetPayload<{
    include: typeof evaluationInclude;
  }>,
): EvaluationView => ({
  versionNumber: row.versionNumber,
  defenseDate: row.defenseDate.toISOString().slice(0, 10),
  result: row.result,
  comments: row.comments,
  recordedBy: row.recordedBy,
  createdAt: row.createdAt,
});

/** Parses YYYY-MM-DD as a UTC calendar date; rejects impossible dates such as 2026-02-31. */
function parseDate(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new ValidationFailedException([
      { field: 'defenseDate', rules: ['isDate'] },
    ]);
  }
  return date;
}

/** Evaluation, completion confirmations and project completion (Milestone 7). */
@Injectable()
export class ProjectCompletionService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  async get(actor: Actor, projectId: string): Promise<CompletionView> {
    return this.state(this.database.getClient(), actor, projectId);
  }

  /** University Admin records an official evaluation; corrections are new versions. */
  async recordEvaluation(
    actor: Actor,
    projectId: string,
    dto: RecordEvaluationDto,
  ): Promise<CompletionView> {
    const defenseDate = parseDate(dto.defenseDate);
    await this.database.getClient().$transaction(async (tx) => {
      await this.assertEditable(tx, actor, projectId);
      await lockProject(tx, actor, projectId);
      const context = await tx.project.findFirstOrThrow({
        where: visibleProjectWhere(actor, { id: projectId }),
        select: {
          universityId: true,
          academicTermId: true,
          ...academicWorkSelect,
        },
      });
      if (academicWorkRequirements(academicWork(context)).some((r) => !r.met)) {
        throw new CodedConflictException(
          ERROR_CODES.COMPLETION_REQUIREMENTS_NOT_MET,
        );
      }
      const latest = await tx.projectEvaluation.findFirst({
        where: { projectId },
        orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true },
      });
      const versionNumber = (latest?.versionNumber ?? 0) + 1;
      const row = await tx.projectEvaluation.create({
        data: {
          projectId,
          universityId: context.universityId,
          academicTermId: context.academicTermId,
          versionNumber,
          defenseDate,
          result: dto.result,
          comments: dto.comments ?? null,
          recordedById: actor.userId,
        },
        select: { id: true },
      });
      await writeAudit(tx, actor, {
        action: 'PROJECT_EVALUATION_RECORDED',
        entityType: 'project',
        entityId: projectId,
        details: { evaluationId: row.id, versionNumber },
      });
    });
    return this.get(actor, projectId);
  }

  /** A student or supervising lecturer confirms completion once. */
  async confirm(actor: Actor, projectId: string): Promise<CompletionView> {
    try {
      const confirmCompletion = async (tx: Client) => {
        await this.assertEditable(tx, actor, projectId);
        await lockProject(tx, actor, projectId);
        if (actor.role === 'STUDENT') {
          await lockEligibleStudents(tx, actor.tenant, [actor.userId]);
        }
        const context = await tx.project.findFirstOrThrow({
          where: visibleProjectWhere(actor, { id: projectId }),
          select: {
            universityId: true,
            academicTermId: true,
            ...academicWorkSelect,
            students: actor.role === 'STUDENT' && {
              where: { studentId: actor.userId, isActive: true },
              select: { studentId: true },
            },
            evaluations: { take: 1, select: { id: true } },
            confirmations: {
              where: { userId: actor.userId },
              select: { userId: true },
            },
          },
        });
        const work = academicWork(context);
        const rules = completionRules(work.components);
        const required =
          actor.role === 'STUDENT'
            ? rules.requireStudentConfirmation
            : rules.requireSupervisorConfirmation;
        if (!required) {
          throw new CodedConflictException(
            ERROR_CODES.CONFIRMATION_NOT_REQUIRED,
          );
        }
        const role = actor.role;
        if (
          role !== 'LECTURER' &&
          (role !== 'STUDENT' || !context.students?.length)
        ) {
          throw new NotFoundException();
        }
        if (context.confirmations.length) {
          throw new CodedConflictException(
            ERROR_CODES.CONFIRMATION_ALREADY_RECORDED,
          );
        }
        if (
          confirmationPrerequisites(
            { ...work, hasEvaluation: context.evaluations.length > 0 },
            rules,
          ).some((requirement) => !requirement.met)
        ) {
          throw new CodedConflictException(
            ERROR_CODES.COMPLETION_REQUIREMENTS_NOT_MET,
          );
        }
        await tx.projectCompletionConfirmation.create({
          data: {
            projectId,
            userId: actor.userId,
            universityId: context.universityId,
            academicTermId: context.academicTermId,
            role,
          },
        });
        await writeAudit(tx, actor, {
          action: 'PROJECT_COMPLETION_CONFIRMED',
          entityType: 'project',
          entityId: projectId,
          details: { role },
        });
      };
      // Several short statements can exceed Prisma's default transaction budget.
      await this.database.getClient().$transaction(confirmCompletion, {
        timeout: 15_000,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new CodedConflictException(
          ERROR_CODES.CONFIRMATION_ALREADY_RECORDED,
        );
      }
      throw error;
    }
    return this.get(actor, projectId);
  }

  /**
   * University Admin completes the project. Eligibility is recomputed inside the transaction
   * from the immutable snapshot; the project and its student rows are locked so concurrent
   * registrations or approvals of the same students are serialized against it.
   */
  async complete(actor: Actor, projectId: string): Promise<CompletionView> {
    const completeProject = async (tx: Prisma.TransactionClient) => {
      await this.assertEditable(tx, actor, projectId);
      await lockProject(tx, actor, projectId);
      await tx.$queryRaw`
        SELECT u."id" FROM "users" u
          JOIN "project_students" ps ON ps."student_id" = u."id"
         WHERE ps."project_id" = ${projectId}::uuid
         ORDER BY u."id" FOR UPDATE OF u`;
      const view = await this.state(tx, actor, projectId);
      if (!view.eligible) {
        throw new CodedConflictException(
          ERROR_CODES.COMPLETION_REQUIREMENTS_NOT_MET,
        );
      }
      const result = await tx.project.updateMany({
        where: {
          id: projectId,
          universityId: actor.tenant.universityId,
          status: { in: ['IN_PROGRESS', 'UNDER_REVIEW'] },
        },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          completedById: actor.userId,
        },
      });
      if (result.count !== 1) {
        throw new CodedConflictException(ERROR_CODES.PROJECT_READ_ONLY);
      }
      await writeAudit(tx, actor, {
        action: 'PROJECT_COMPLETED',
        entityType: 'project',
        entityId: projectId,
      });
      await notifyProject(tx, actor, projectId, 'Project completed.', true);
    };
    // Eligibility, the status change, audit and notices share this transaction.
    // Hosted pooler round trips can exceed Prisma's default five-second budget.
    await this.database.getClient().$transaction(completeProject, {
      timeout: 15_000,
    });
    return this.get(actor, projectId);
  }

  /** Role check plus lifecycle: terminal projects and CLOSED terms accept no changes. */
  private async assertEditable(
    client: Client,
    actor: Actor,
    projectId: string,
  ): Promise<void> {
    const project = await client.project.findFirst({
      where: visibleProjectWhere(actor, { id: projectId }),
      select: { status: true, term: { select: { status: true } } },
    });
    if (!project) {
      throw new NotFoundException();
    }
    if (isTerminalProject(project.status)) {
      throw new CodedConflictException(ERROR_CODES.PROJECT_READ_ONLY);
    }
    if (project.term.status === 'CLOSED') {
      throw new CodedConflictException(ERROR_CODES.TERM_CLOSED);
    }
  }

  private async state(
    client: Client,
    actor: Actor,
    projectId: string,
  ): Promise<CompletionView> {
    const project = await client.project.findFirst({
      where: visibleProjectWhere(actor, { id: projectId }),
      select: {
        id: true,
        status: true,
        completedAt: true,
        completedBy: { select: { id: true, fullName: true } },
        term: { select: { status: true } },
        students: {
          where: { isActive: true },
          select: { student: { select: { id: true, fullName: true } } },
        },
        supervisors: {
          select: { lecturer: { select: { id: true, fullName: true } } },
        },
        ...academicWorkSelect,
        evaluations: {
          orderBy: { versionNumber: 'desc' },
          include: evaluationInclude,
        },
        confirmations: { select: { userId: true, confirmedAt: true } },
      },
    });
    if (!project) {
      throw new NotFoundException();
    }
    const confirmedAt = new Map(
      project.confirmations.map((c) => [c.userId, c.confirmedAt]),
    );
    const students = project.students.map((s) => s.student);
    const supervisors = project.supervisors.map((s) => s.lecturer);
    const { rules, requirements, eligible } = evaluateCompletion({
      ...academicWork(project),
      hasEvaluation: project.evaluations.length > 0,
      studentIds: students.map((s) => s.id),
      supervisorIds: supervisors.map((s) => s.id),
      confirmedUserIds: new Set(confirmedAt.keys()),
    });
    const terminal = isTerminalProject(project.status);
    const graduated =
      actor.role === 'STUDENT' &&
      (await graduatedStudentIds(client, [actor.userId])).size > 0;
    const editable = !terminal && project.term.status !== 'CLOSED';
    const history = project.evaluations.map(toEvaluation);
    const mine =
      (actor.role === 'STUDENT' &&
        students.some((s) => s.id === actor.userId) &&
        rules.requireStudentConfirmation) ||
      (actor.role === 'LECTURER' &&
        supervisors.some((s) => s.id === actor.userId) &&
        rules.requireSupervisorConfirmation);
    const unmetWork = requirements.filter(
      (r) =>
        !r.met &&
        (r.key === 'PROGRESS_REPORTS_APPROVED' ||
          r.key === 'FINAL_DOCUMENT_APPROVED'),
    );
    const missingEvaluation = requirements.find(
      (r) => !r.met && r.key === 'EVALUATION_RECORDED',
    );
    const canEvaluate = editable && actor.role === EVALUATOR_ROLE;
    const confirmationAvailable =
      editable && !graduated && mine && !confirmedAt.has(actor.userId);
    const confirmationBlockedReason = confirmationAvailable
      ? [...unmetWork, ...(missingEvaluation ? [missingEvaluation] : [])]
          .map((r) => r.detail)
          .join(' ') || null
      : null;
    return {
      projectStatus: project.status,
      readOnly: terminal,
      completedAt: project.completedAt,
      completedBy: project.completedBy,
      rules,
      requirements,
      eligible,
      evaluation: history[0] ?? null,
      evaluationHistory: history,
      confirmations: [
        ...students.map((s) => ({
          userId: s.id,
          fullName: s.fullName,
          role: 'STUDENT' as const,
          confirmedAt: confirmedAt.get(s.id) ?? null,
        })),
        ...supervisors.map((s) => ({
          userId: s.id,
          fullName: s.fullName,
          role: 'LECTURER' as const,
          confirmedAt: confirmedAt.get(s.id) ?? null,
        })),
      ],
      canEvaluate,
      evaluationBlockedReason: canEvaluate
        ? unmetWork.map((r) => r.detail).join(' ') || null
        : null,
      canConfirm: confirmationAvailable && !confirmationBlockedReason,
      confirmationBlockedReason,
      canComplete: editable && actor.role === COMPLETION_ROLE,
      graduated,
    };
  }
}
