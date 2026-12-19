import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  scopeToUniversity,
  type Actor,
  type TenantContext,
} from '../authorization/index.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import { ValidationFailedException } from '../common/validation.js';
import { DatabaseService } from '../database/database.service.js';
import { WorkflowConfigurationService } from '../workflow/workflow-configuration.service.js';
import type {
  RegistrationListQueryDto,
  ResubmitRegistrationDto,
  ReviewRegistrationDto,
  SubmitRegistrationDto,
} from './dto/projects.dto.js';
import {
  assertActiveUser,
  assertTermOpen,
  createSnapshot,
  TOPIC_REGISTRATION,
  topicRules,
  type Client,
} from './project-workflow.js';

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

const include = {
  term: { select: { id: true, code: true, name: true, status: true } },
  student: { select: { id: true, fullName: true, email: true } },
  preferredLecturer: { select: { id: true, fullName: true } },
  configuration: {
    select: {
      version: true,
      status: true,
      components: {
        where: { componentKey: TOPIC_REGISTRATION },
        select: { componentKey: true, isEnabled: true, settings: true },
      },
    },
  },
} satisfies Prisma.RegistrationRequestInclude;

type Row = Prisma.RegistrationRequestGetPayload<{ include: typeof include }>;

export interface RegistrationView {
  id: string;
  term: { id: string; code: string; name: string; status: string };
  student: { id: string; fullName: string; email: string };
  preferredLecturer: { id: string; fullName: string } | null;
  title: string;
  description: string;
  status: string;
  projectId: string | null;
  workflowVersion: number;
  workflowStatus: string;
  rules: ReturnType<typeof topicRules>;
  /** Whether the caller may approve/reject/request revision right now. */
  canReview: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface RegistrationDetailView extends RegistrationView {
  events: {
    id: string;
    type: string;
    comment: string | null;
    title: string | null;
    description: string | null;
    actor: { id: string; fullName: string };
    createdAt: Date;
  }[];
}

const isConflict = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  (error.code === 'P2002' || error.code === 'P2034');

function reviewable(row: Row, actor: Actor): boolean {
  if (row.status !== 'PENDING' || row.term.status === 'CLOSED') {
    return false;
  }
  if (actor.role === 'UNIVERSITY_ADMIN') {
    return true;
  }
  const rules = rulesOf(row);
  return (
    actor.role === 'LECTURER' &&
    rules.lecturerApprovalRequired &&
    row.preferredLecturerId === actor.userId
  );
}

function rulesOf(row: Row) {
  return topicRules(
    row.configuration.components.map((c) => ({
      key: c.componentKey,
      enabled: c.isEnabled,
      settings: c.settings,
    })),
  );
}

function toView(row: Row, actor: Actor): RegistrationView {
  return {
    id: row.id,
    term: row.term,
    student: row.student,
    preferredLecturer: row.preferredLecturer,
    title: row.title,
    description: row.description,
    status: row.status,
    projectId: row.projectId,
    workflowVersion: row.configuration.version,
    workflowStatus: row.configuration.status,
    rules: rulesOf(row),
    canReview: reviewable(row, actor),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function required(field: string): ValidationFailedException {
  return new ValidationFailedException([{ field, rules: ['isRequired'] }]);
}

/** Topic registration: submission, resubmission and review (tenant from the actor only). */
@Injectable()
export class RegistrationsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(WorkflowConfigurationService)
    private readonly workflow: WorkflowConfigurationService,
  ) {}

  /** Open terms with an enabled Topic Registration, plus selectable lecturers. */
  async options(tenant: TenantContext) {
    const client = this.database.getClient();
    const [terms, lecturers] = await Promise.all([
      client.academicTerm.findMany({
        where: scopeToUniversity(tenant, {
          status: { not: 'CLOSED' as const },
        }),
        orderBy: { startDate: 'desc' },
        select: { id: true, code: true, name: true, status: true },
      }),
      client.user.findMany({
        where: scopeToUniversity(tenant, {
          role: 'LECTURER' as const,
          isActive: true,
        }),
        orderBy: { fullName: 'asc' },
        select: { id: true, fullName: true },
      }),
    ]);
    const termOptions = [] as {
      id: string;
      code: string;
      name: string;
      available: boolean;
      workflowVersion: number | null;
      requireLecturerPreference: boolean;
    }[];
    for (const term of terms) {
      const source = await this.workflow.findPublishedSource(
        tenant,
        term.id,
        client,
      );
      const rules = source ? topicRules(source.components) : null;
      termOptions.push({
        id: term.id,
        code: term.code,
        name: term.name,
        available: rules?.enabled === true,
        workflowVersion: source?.configurationVersion ?? null,
        requireLecturerPreference: rules?.requireLecturerPreference === true,
      });
    }
    return { terms: termOptions, lecturers };
  }

  async list(
    actor: Actor,
    query: RegistrationListQueryDto,
  ): Promise<Paged<RegistrationView>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where = this.visibleWhere(actor, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.termId ? { academicTermId: query.termId } : {}),
    });
    const client = this.database.getClient();
    const [total, rows] = await Promise.all([
      client.registrationRequest.count({ where }),
      client.registrationRequest.findMany({
        where,
        include,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: rows.map((row) => toView(row, actor)),
      total,
      page,
      pageSize,
    };
  }

  async get(actor: Actor, id: string): Promise<RegistrationDetailView> {
    const client = this.database.getClient();
    const row = await client.registrationRequest.findFirst({
      where: this.visibleWhere(actor, { id }),
      include: {
        ...include,
        events: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: { actor: { select: { id: true, fullName: true } } },
        },
      },
    });
    if (!row) {
      throw new NotFoundException();
    }
    return {
      ...toView(row, actor),
      events: row.events.map((e) => ({
        id: e.id,
        type: e.eventType,
        comment: e.comment,
        title: e.title,
        description: e.description,
        actor: e.actor,
        createdAt: e.createdAt,
      })),
    };
  }

  async submit(
    actor: Actor,
    dto: SubmitRegistrationDto,
  ): Promise<RegistrationDetailView> {
    const { tenant } = actor;
    try {
      const id = await this.database.getClient().$transaction(async (tx) => {
        await assertTermOpen(tx, tenant, dto.termId);
        const source = await this.workflow.findPublishedSource(
          tenant,
          dto.termId,
          tx,
        );
        if (!source) {
          throw new CodedConflictException(ERROR_CODES.WORKFLOW_NOT_PUBLISHED);
        }
        const rules = topicRules(source.components);
        if (!rules.enabled) {
          throw new CodedConflictException(
            ERROR_CODES.REGISTRATION_NOT_AVAILABLE,
          );
        }
        if (rules.requireLecturerPreference && !dto.preferredLecturerId) {
          throw required('preferredLecturerId');
        }
        if (dto.preferredLecturerId) {
          await assertActiveUser(
            tx,
            tenant,
            dto.preferredLecturerId,
            'LECTURER',
          );
        }
        await this.assertStudentFree(tx, actor.userId, dto.termId);
        const open = await tx.registrationRequest.findFirst({
          where: {
            studentId: actor.userId,
            academicTermId: dto.termId,
            status: { in: ['PENDING', 'REVISION_REQUESTED'] },
          },
          select: { id: true },
        });
        if (open) {
          throw new CodedConflictException(
            ERROR_CODES.OPEN_REGISTRATION_EXISTS,
          );
        }
        const created = await tx.registrationRequest.create({
          data: {
            universityId: tenant.universityId,
            academicTermId: dto.termId,
            studentId: actor.userId,
            preferredLecturerId: dto.preferredLecturerId ?? null,
            workflowConfigurationId: source.configurationId,
            title: dto.title,
            description: dto.description,
            events: {
              create: {
                actorId: actor.userId,
                eventType: 'SUBMITTED',
                title: dto.title,
                description: dto.description,
              },
            },
          },
          select: { id: true },
        });
        return created.id;
      });
      return await this.get(actor, id);
    } catch (error) {
      this.fail(error);
    }
  }

  async resubmit(
    actor: Actor,
    id: string,
    dto: ResubmitRegistrationDto,
  ): Promise<RegistrationDetailView> {
    const { tenant } = actor;
    try {
      await this.database.getClient().$transaction(async (tx) => {
        const row = await this.lock(tx, tenant, id);
        if (row.studentId !== actor.userId) {
          throw new NotFoundException();
        }
        if (row.status !== 'REVISION_REQUESTED') {
          throw new CodedConflictException(
            ERROR_CODES.REGISTRATION_NOT_REVIEWABLE,
          );
        }
        await assertTermOpen(tx, tenant, row.academicTermId);
        // Rules stay those of the pinned version, even if it has been superseded.
        const pinned = await this.workflow.findSourceById(
          tenant,
          row.academicTermId,
          row.workflowConfigurationId,
          tx,
        );
        if (!pinned) {
          throw new CodedConflictException(ERROR_CODES.WORKFLOW_NOT_PUBLISHED);
        }
        const rules = topicRules(pinned.components);
        const preferredId = dto.preferredLecturerId ?? row.preferredLecturerId;
        if (rules.requireLecturerPreference && !preferredId) {
          throw required('preferredLecturerId');
        }
        if (dto.preferredLecturerId) {
          await assertActiveUser(
            tx,
            tenant,
            dto.preferredLecturerId,
            'LECTURER',
          );
        }
        await this.assertStudentFree(tx, actor.userId, row.academicTermId);
        await tx.registrationRequest.update({
          where: { id },
          data: {
            title: dto.title,
            description: dto.description,
            preferredLecturerId: preferredId,
            status: 'PENDING',
            events: {
              create: {
                actorId: actor.userId,
                eventType: 'RESUBMITTED',
                title: dto.title,
                description: dto.description,
              },
            },
          },
        });
      });
      return await this.get(actor, id);
    } catch (error) {
      this.fail(error);
    }
  }

  async review(
    actor: Actor,
    id: string,
    dto: ReviewRegistrationDto,
  ): Promise<RegistrationDetailView> {
    const { tenant } = actor;
    if (dto.decision !== 'APPROVE' && !dto.comment) {
      throw required('comment');
    }
    try {
      await this.database.getClient().$transaction(async (tx) => {
        const row = await this.lock(tx, tenant, id);
        const pinned = await this.workflow.findSourceById(
          tenant,
          row.academicTermId,
          row.workflowConfigurationId,
          tx,
        );
        if (!pinned) {
          throw new CodedConflictException(ERROR_CODES.WORKFLOW_NOT_PUBLISHED);
        }
        const rules = topicRules(pinned.components);
        if (actor.role === 'LECTURER') {
          if (row.preferredLecturerId !== actor.userId) {
            throw new NotFoundException();
          }
          if (!rules.lecturerApprovalRequired) {
            throw new ForbiddenException();
          }
        }
        if (row.status !== 'PENDING') {
          throw new CodedConflictException(
            ERROR_CODES.REGISTRATION_NOT_REVIEWABLE,
          );
        }
        await assertTermOpen(tx, tenant, row.academicTermId);

        if (dto.decision !== 'APPROVE') {
          await tx.registrationRequest.update({
            where: { id },
            data: {
              status:
                dto.decision === 'REJECT' ? 'REJECTED' : 'REVISION_REQUESTED',
              events: {
                create: {
                  actorId: actor.userId,
                  eventType:
                    dto.decision === 'REJECT'
                      ? 'REJECTED'
                      : 'REVISION_REQUESTED',
                  comment: dto.comment ?? null,
                },
              },
            },
          });
          return;
        }

        const supervisorId =
          actor.role === 'LECTURER'
            ? actor.userId
            : (dto.supervisorId ?? row.preferredLecturerId);
        if (!supervisorId) {
          throw required('supervisorId');
        }
        await assertActiveUser(tx, tenant, supervisorId, 'LECTURER');
        await assertActiveUser(tx, tenant, row.studentId, 'STUDENT');
        await this.assertStudentFree(tx, row.studentId, row.academicTermId);

        const project = await tx.project.create({
          data: {
            universityId: tenant.universityId,
            academicTermId: row.academicTermId,
            title: row.title,
            description: row.description,
            source: 'ONLINE_REGISTRATION',
            createdById: actor.userId,
            students: {
              create: {
                studentId: row.studentId,
              },
            },
            supervisors: {
              create: {
                lecturerId: supervisorId,
              },
            },
          },
          select: { id: true, universityId: true, academicTermId: true },
        });
        await createSnapshot(tx, project, pinned);
        await tx.registrationRequest.update({
          where: { id },
          data: {
            status: 'APPROVED',
            projectId: project.id,
            events: {
              create: {
                actorId: actor.userId,
                eventType: 'APPROVED',
                comment: dto.comment ?? null,
              },
            },
          },
        });
      });
      return await this.get(actor, id);
    } catch (error) {
      this.fail(error);
    }
  }

  private visibleWhere(
    actor: Actor,
    extra: Prisma.RegistrationRequestWhereInput,
  ): Prisma.RegistrationRequestWhereInput {
    const where = scopeToUniversity(actor.tenant, extra);
    if (actor.role === 'STUDENT') {
      return { ...where, studentId: actor.userId };
    }
    if (actor.role === 'LECTURER') {
      return { ...where, preferredLecturerId: actor.userId };
    }
    return where;
  }

  /** Row-locks the request so concurrent reviews and resubmissions are serialized. */
  private async lock(tx: Client, tenant: TenantContext, id: string) {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "registration_requests"
       WHERE "id" = ${id}::uuid AND "university_id" = ${tenant.universityId}::uuid
         FOR UPDATE`;
    if (locked.length === 0) {
      throw new NotFoundException();
    }
    return tx.registrationRequest.findUniqueOrThrow({ where: { id } });
  }

  private async assertStudentFree(
    tx: Client,
    studentId: string,
    termId: string,
  ): Promise<void> {
    const existing = await tx.projectStudent.findFirst({
      where: { studentId, academicTermId: termId },
      select: { projectId: true },
    });
    if (existing) {
      throw new CodedConflictException(ERROR_CODES.STUDENT_ALREADY_HAS_PROJECT);
    }
  }

  private fail(error: unknown): never {
    if (isConflict(error)) {
      throw new CodedConflictException(ERROR_CODES.OPEN_REGISTRATION_EXISTS);
    }
    throw error;
  }
}
