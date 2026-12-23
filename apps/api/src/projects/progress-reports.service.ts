import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { Actor } from '../authorization/index.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import { DatabaseService } from '../database/database.service.js';
import { lockEligibleStudents } from './eligibility.js';
import {
  ACTIVITY_CLOCK,
  assertMutable,
  isMutable,
  loadActivity,
  lockProject,
  PROGRESS_REPORTING,
  type ActivityClock,
  type ActivityContext,
} from './activity-context.js';
import { notifyProject } from './notify.js';
import type {
  ReviewSubmissionDto,
  SubmitReportDto,
} from './dto/activities.dto.js';
import {
  lastOpenPeriod,
  MAX_LISTED_PERIODS,
  REPORT_SCHEDULE_CUTOVER,
  reportingSchedule,
  scheduledPeriod,
  progressRules,
  type ProgressRules,
} from './schedule.js';

const reportInclude = {
  versions: {
    orderBy: { versionNumber: 'asc' },
    include: {
      submittedBy: { select: { id: true, fullName: true } },
      review: {
        include: { reviewer: { select: { id: true, fullName: true } } },
      },
    },
  },
} satisfies Prisma.ProgressReportInclude;

type ReportRow = Prisma.ProgressReportGetPayload<{
  include: typeof reportInclude;
}>;

export interface ReportView {
  id: string;
  periodNumber: number;
  status: string;
  currentVersion: number;
  versions: {
    versionNumber: number;
    content: string;
    isLate: boolean;
    submittedAt: Date;
    submittedBy: { id: string; fullName: string };
    review: {
      decision: string;
      feedback: string | null;
      createdAt: Date;
      reviewer: { id: string; fullName: string };
    } | null;
  }[];
}

export type PeriodState =
  | 'OPEN'
  | 'OVERDUE'
  | 'MISSED'
  | 'SUBMITTED'
  | 'REVISION_REQUESTED'
  | 'APPROVED';

export interface PeriodView {
  number: number;
  start: string;
  end: string;
  dueAt: Date;
  state: PeriodState;
  canSubmit: boolean;
  canReview: boolean;
  report: ReportView | null;
}

export interface ProgressView {
  rules: ProgressRules;
  readOnly: boolean;
  periods: PeriodView[];
}

const toReport = (row: ReportRow): ReportView => ({
  id: row.id,
  periodNumber: row.periodNumber,
  status: row.status,
  currentVersion: row.currentVersion,
  versions: row.versions.map((v) => ({
    versionNumber: v.versionNumber,
    content: v.content,
    isLate: v.isLate,
    submittedAt: v.submittedAt,
    submittedBy: v.submittedBy,
    review: v.review
      ? {
          decision: v.review.decision,
          feedback: v.review.feedback,
          createdAt: v.review.createdAt,
          reviewer: v.review.reviewer,
        }
      : null,
  })),
});

function rulesOf(context: ActivityContext): ProgressRules {
  const rules = progressRules(context.settings);
  if (!rules) {
    throw new CodedConflictException(ERROR_CODES.COMPONENT_DISABLED);
  }
  return rules;
}

/** Progress reports of a project, driven only by the project's workflow snapshot. */
@Injectable()
export class ProgressReportsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ACTIVITY_CLOCK) private readonly now: ActivityClock,
    @Inject(REPORT_SCHEDULE_CUTOVER) private readonly cutover: () => number,
  ) {}

  async list(actor: Actor, projectId: string): Promise<ProgressView> {
    const client = this.database.getClient();
    const context = await loadActivity(
      client,
      actor,
      projectId,
      PROGRESS_REPORTING,
    );
    const rules = rulesOf(context);
    const reports = await client.progressReport.findMany({
      where: { projectId, universityId: context.universityId },
      include: reportInclude,
    });
    const byPeriod = new Map(reports.map((r) => [r.periodNumber, r]));
    const now = this.now();
    const schedule = reportingSchedule(context, this.cutover());
    const current = lastOpenPeriod(schedule, rules, now);
    const numbers = new Set<number>(byPeriod.keys());
    for (
      let n = Math.max(1, current - MAX_LISTED_PERIODS + 1);
      n <= current;
      n += 1
    ) {
      numbers.add(n);
    }
    const mutable = isMutable(context);
    const periods = [...numbers]
      .sort((a, b) => b - a)
      .flatMap((number): PeriodView[] => {
        const row = byPeriod.get(number);
        const period = row
          ? {
              number,
              start: row.periodStart.toISOString().slice(0, 10),
              end: row.periodEnd.toISOString().slice(0, 10),
              dueAt: row.dueAt,
            }
          : scheduledPeriod(schedule, rules, number);
        if (!period) return [];
        const overdue = now.getTime() > period.dueAt.getTime();
        const state: PeriodState = row
          ? row.status
          : !overdue
            ? 'OPEN'
            : rules.allowLateSubmission
              ? 'OVERDUE'
              : 'MISSED';
        return [
          {
            ...period,
            state,
            canSubmit:
              mutable &&
              actor.role === 'STUDENT' &&
              context.isActiveStudent &&
              (row ? row.status === 'REVISION_REQUESTED' : state !== 'MISSED'),
            canReview:
              mutable &&
              actor.role === 'LECTURER' &&
              context.isSupervisor &&
              row?.status === 'SUBMITTED',
            report: row ? toReport(row) : null,
          },
        ];
      });
    return { rules, readOnly: !mutable, periods };
  }

  /** First submission of a period, or the resubmission after a revision was requested. */
  async submit(
    actor: Actor,
    projectId: string,
    dto: SubmitReportDto,
  ): Promise<ReportView> {
    try {
      const id = await this.database.getClient().$transaction(async (tx) => {
        const context = await loadActivity(
          tx,
          actor,
          projectId,
          PROGRESS_REPORTING,
        );
        assertMutable(context);
        if (actor.role !== 'STUDENT' || !context.isActiveStudent) {
          throw new NotFoundException();
        }

        const rules = rulesOf(context);
        await lockProject(tx, actor, projectId);
        await lockEligibleStudents(tx, actor.tenant, [actor.userId]);
        const now = this.now();
        const existing = await tx.progressReport.findUnique({
          where: {
            projectId_periodNumber: {
              projectId,
              periodNumber: dto.periodNumber,
            },
          },
        });
        if (existing) {
          if (existing.status !== 'REVISION_REQUESTED') {
            throw new CodedConflictException(ERROR_CODES.REPORT_NOT_REVISABLE);
          }
          const versionNumber = existing.currentVersion + 1;
          await tx.progressReportVersion.create({
            data: {
              reportId: existing.id,
              versionNumber,
              universityId: context.universityId,
              content: dto.content,
              submittedById: actor.userId,
              isLate: false,
            },
          });
          await tx.progressReport.update({
            where: { id: existing.id },
            data: { status: 'SUBMITTED', currentVersion: versionNumber },
          });
          return existing.id;
        }
        const schedule = reportingSchedule(context, this.cutover());
        const current = lastOpenPeriod(schedule, rules, now);
        const period =
          dto.periodNumber >= 1 && dto.periodNumber <= current
            ? scheduledPeriod(schedule, rules, dto.periodNumber)
            : null;
        if (!period) {
          throw new CodedConflictException(
            ERROR_CODES.REPORT_PERIOD_NOT_AVAILABLE,
          );
        }
        const late = now.getTime() > period.dueAt.getTime();
        if (late && !rules.allowLateSubmission) {
          throw new CodedConflictException(ERROR_CODES.REPORT_PERIOD_CLOSED);
        }
        const report = await tx.progressReport.create({
          data: {
            projectId,
            universityId: context.universityId,
            academicTermId: context.academicTermId,
            periodNumber: period.number,
            periodStart: new Date(period.start),
            periodEnd: new Date(period.end),
            dueAt: period.dueAt,
          },
          select: { id: true },
        });
        await tx.progressReportVersion.create({
          data: {
            reportId: report.id,
            versionNumber: 1,
            universityId: context.universityId,
            content: dto.content,
            submittedById: actor.userId,
            isLate: late,
          },
        });
        return report.id;
      });
      return await this.get(projectId, id);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2002' || error.code === 'P2034')
      ) {
        throw new CodedConflictException(ERROR_CODES.REPORT_NOT_REVISABLE);
      }
      throw error;
    }
  }

  /** A supervising lecturer approves the latest version or requests a revision. */
  async review(
    actor: Actor,
    projectId: string,
    reportId: string,
    dto: ReviewSubmissionDto,
  ): Promise<ReportView> {
    await this.database.getClient().$transaction(async (tx) => {
      const context = await loadActivity(
        tx,
        actor,
        projectId,
        PROGRESS_REPORTING,
      );
      if (actor.role !== 'LECTURER' || !context.isSupervisor) {
        throw new NotFoundException();
      }
      assertMutable(context);
      await lockProject(tx, actor, projectId);
      const report = await tx.progressReport.findFirst({
        where: { id: reportId, projectId, universityId: context.universityId },
      });
      if (!report) {
        throw new NotFoundException();
      }
      if (report.status !== 'SUBMITTED') {
        throw new CodedConflictException(ERROR_CODES.SUBMISSION_NOT_REVIEWABLE);
      }
      const approved = dto.decision === 'APPROVE';
      await tx.progressReportReview.create({
        data: {
          reportId,
          versionNumber: report.currentVersion,
          universityId: context.universityId,
          reviewerId: actor.userId,
          decision: approved ? 'APPROVED' : 'REVISION_REQUESTED',
          feedback: dto.feedback ?? null,
        },
      });
      await tx.progressReport.update({
        where: { id: reportId },
        data: { status: approved ? 'APPROVED' : 'REVISION_REQUESTED' },
      });
      await notifyProject(
        tx,
        actor,
        projectId,
        approved
          ? 'Progress report approved.'
          : 'Progress report revision requested.',
      );
    });
    return this.get(projectId, reportId);
  }

  private async get(projectId: string, reportId: string): Promise<ReportView> {
    const row = await this.database.getClient().progressReport.findFirst({
      where: { id: reportId, projectId },
      include: reportInclude,
    });
    if (!row) {
      throw new NotFoundException();
    }
    return toReport(row);
  }
}
