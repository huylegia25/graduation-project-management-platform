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
import { writeAudit } from './audit.js';
import type {
  RegistrationListQueryDto,
  ResubmitRegistrationDto,
  RespondMembershipDto,
  ReviewRegistrationDto,
  SubmitRegistrationDto,
  WithdrawRegistrationDto,
} from './dto/projects.dto.js';
import {
  assertStudentsEligible,
  graduatedStudentIds,
  lockEligibleStudents,
  OPEN_REGISTRATION_STATUSES,
} from './eligibility.js';
import {
  createProjectTransaction,
  lockProjectCreationRows,
} from './project-creation-transaction.js';
import {
  assertActiveUser,
  assertTermOpen,
  createSnapshot,
  TOPIC_REGISTRATION,
  topicRules,
  type Client,
} from './project-workflow.js';
import { notify } from './notify.js';

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

const include = {
  term: { select: { id: true, code: true, name: true, status: true } },
  student: { select: { id: true, fullName: true, email: true } },
  members: {
    orderBy: [{ createdAt: 'asc' as const }, { studentId: 'asc' as const }],
    include: { student: { select: { id: true, fullName: true, email: true } } },
  },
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

export interface RegistrationMemberView {
  id: string;
  fullName: string;
  email: string;
  isRepresentative: boolean;
  /** PENDING until the student responds; DECLINED members block approval. */
  status: string;
  respondedAt: Date | null;
}

export interface RegistrationView {
  id: string;
  term: { id: string; code: string; name: string; status: string };
  /** The group representative (the submitting student). */
  student: { id: string; fullName: string; email: string };
  members: RegistrationMemberView[];
  allMembersConfirmed: boolean;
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
  /** Representative only: edit/resubmit/withdraw rights. */
  canWithdraw: boolean;
  /** The caller is a non-representative member who still has to answer. */
  canRespond: boolean;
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

const isOpen = (status: string): boolean =>
  (OPEN_REGISTRATION_STATUSES as readonly string[]).includes(status);

function toView(row: Row, actor: Actor, graduated: boolean): RegistrationView {
  const openTerm = row.term.status !== 'CLOSED';
  const mine = row.members.find((m) => m.studentId === actor.userId);
  return {
    id: row.id,
    term: row.term,
    student: row.student,
    members: row.members.map((m) => ({
      ...m.student,
      isRepresentative: m.studentId === row.studentId,
      status: m.status,
      respondedAt: m.respondedAt,
    })),
    allMembersConfirmed: row.members.every((m) => m.status === 'CONFIRMED'),
    preferredLecturer: row.preferredLecturer,
    title: row.title,
    description: row.description,
    status: row.status,
    projectId: row.projectId,
    workflowVersion: row.configuration.version,
    workflowStatus: row.configuration.status,
    rules: rulesOf(row),
    canReview: reviewable(row, actor),
    canWithdraw:
      actor.role === 'STUDENT' &&
      !graduated &&
      row.studentId === actor.userId &&
      isOpen(row.status),
    canRespond:
      actor.role === 'STUDENT' &&
      !graduated &&
      mine?.status === 'PENDING' &&
      mine.isActive &&
      isOpen(row.status) &&
      openTerm,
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

  /** Open terms, selectable lecturers/students and the caller's graduation status. */
  async options(actor: Actor) {
    const { tenant } = actor;
    const client = this.database.getClient();
    const [terms, lecturers, students, graduated] = await Promise.all([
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
      client.user.findMany({
        where: scopeToUniversity(tenant, {
          role: 'STUDENT' as const,
          isActive: true,
          id: { not: actor.userId },
          NOT: {
            projectStudents: {
              some: { project: { status: 'COMPLETED' as const } },
            },
          },
        }),
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
        take: 500,
        select: { id: true, fullName: true, email: true },
      }),
      graduatedStudentIds(client, [actor.userId]),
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
    return {
      terms: termOptions,
      lecturers,
      students,
      graduated: graduated.size > 0,
    };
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
    const [total, rows, graduated] = await Promise.all([
      client.registrationRequest.count({ where }),
      client.registrationRequest.findMany({
        where,
        include,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.isGraduated(client, actor),
    ]);
    return {
      items: rows.map((row) => toView(row, actor, graduated)),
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
      ...toView(row, actor, await this.isGraduated(client, actor)),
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
        if (dto.memberStudentIds?.includes(actor.userId)) {
          throw new ValidationFailedException([
            { field: 'memberStudentIds', rules: ['arrayUnique'] },
          ]);
        }
        const memberIds = dto.memberStudentIds ?? [];
        await assertStudentsEligible(
          tx,
          tenant,
          [actor.userId, ...memberIds],
          dto.termId,
          {
            checkProjectsAcrossTerms: true,
            crossTermRegistrationStudentIds: [actor.userId],
          },
        );
        const now = new Date();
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
        await tx.registrationMember.createMany({
          data: [
            {
              studentId: actor.userId,
              status: 'CONFIRMED' as const,
              respondedAt: now,
            },
            ...memberIds.map((studentId) => ({
              studentId,
              status: 'PENDING' as const,
              respondedAt: null,
            })),
          ].map((m) => ({
            ...m,
            requestId: created.id,
            universityId: tenant.universityId,
            academicTermId: dto.termId,
          })),
        });
        await notify(
          tx,
          actor,
          memberIds,
          dto.title,
          'You were invited to join a topic registration.',
        );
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
        await this.assertRepresentative(tx, row, actor);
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
        await assertStudentsEligible(
          tx,
          tenant,
          row.members
            .filter((m) => m.status !== 'DECLINED')
            .map((m) => m.studentId),
          row.academicTermId,
          { excludeRequestId: id },
        );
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
      const reviewRegistration = async (tx: Client) => {
        const row = await this.lock(tx, tenant, id, dto.decision === 'APPROVE');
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
          const rejected = dto.decision === 'REJECT';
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
          await notify(
            tx,
            actor,
            row.members
              .filter((member) => member.isActive)
              .map((member) => member.studentId),
            row.title,
            rejected
              ? 'Topic registration rejected.'
              : 'Topic registration revision requested.',
          );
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
        // Every member must have confirmed; eligibility is rechecked at approval time.
        if (row.members.some((m) => m.status !== 'CONFIRMED')) {
          throw new CodedConflictException(ERROR_CODES.MEMBERS_NOT_CONFIRMED);
        }
        const studentIds = row.members.map((m) => m.studentId);
        await assertStudentsEligible(
          tx,
          tenant,
          studentIds,
          row.academicTermId,
          {
            excludeRequestId: id,
            checkProjectsAcrossTerms: true,
            nowait: true,
          },
        );

        const project = await tx.project.create({
          data: {
            universityId: tenant.universityId,
            academicTermId: row.academicTermId,
            title: row.title,
            description: row.description,
            source: 'ONLINE_REGISTRATION',
            createdById: actor.userId,
            students: {
              create: studentIds.map((studentId) => ({ studentId })),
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
        await writeAudit(tx, actor, {
          action: 'REGISTRATION_APPROVED',
          entityType: 'registration_request',
          entityId: id,
          details: { projectId: project.id },
        });
        await notify(
          tx,
          actor,
          [...studentIds, supervisorId],
          row.title,
          'Topic registration approved and project created.',
        );
      };
      // The approval includes assignments, a snapshot, history, audit and
      // notices. Hosted database round trips can exceed the default 5 s.
      const client = this.database.getClient();
      if (dto.decision === 'APPROVE') {
        await createProjectTransaction(client, reviewRegistration);
      } else {
        await client.$transaction(reviewRegistration, { timeout: 15_000 });
      }
      return await this.get(actor, id);
    } catch (error) {
      this.fail(error);
    }
  }

  /** Representative withdraws the whole registration before approval. */
  async withdraw(
    actor: Actor,
    id: string,
    dto: WithdrawRegistrationDto,
  ): Promise<RegistrationDetailView> {
    const { tenant } = actor;
    try {
      await this.database.getClient().$transaction(async (tx) => {
        const row = await this.lock(tx, tenant, id);
        await this.assertRepresentative(tx, row, actor);
        if (!isOpen(row.status)) {
          throw new CodedConflictException(
            ERROR_CODES.REGISTRATION_NOT_WITHDRAWABLE,
          );
        }
        await lockEligibleStudents(tx, tenant, [actor.userId]);
        // Administrative cleanup exception: withdrawal is allowed in a CLOSED term.
        await tx.registrationRequest.update({
          where: { id },
          data: {
            status: 'WITHDRAWN',
            events: {
              create: {
                actorId: actor.userId,
                eventType: 'WITHDRAWN',
                comment: dto.comment ?? null,
              },
            },
          },
        });
        await notify(
          tx,
          actor,
          row.members
            .filter((member) => member.isActive)
            .map((member) => member.studentId),
          row.title,
          'Topic registration withdrawn.',
        );
      });
      return await this.get(actor, id);
    } catch (error) {
      this.fail(error);
    }
  }

  /** A listed member confirms or declines taking part (representative is pre-confirmed). */
  async respond(
    actor: Actor,
    id: string,
    dto: RespondMembershipDto,
  ): Promise<RegistrationDetailView> {
    const { tenant } = actor;
    try {
      await this.database.getClient().$transaction(async (tx) => {
        const row = await this.lock(tx, tenant, id);
        const mine = row.members.find((m) => m.studentId === actor.userId);
        if (!mine) {
          throw new NotFoundException();
        }
        if (
          !isOpen(row.status) ||
          mine.status !== 'PENDING' ||
          !mine.isActive
        ) {
          throw new CodedConflictException(
            ERROR_CODES.MEMBER_RESPONSE_NOT_ALLOWED,
          );
        }
        await assertTermOpen(tx, tenant, row.academicTermId);
        if (dto.decision === 'CONFIRM') {
          await assertStudentsEligible(
            tx,
            tenant,
            [actor.userId],
            row.academicTermId,
            { excludeRequestId: id, checkProjectsAcrossTerms: true },
          );
        } else {
          await lockEligibleStudents(tx, tenant, [actor.userId]);
        }
        await tx.registrationMember.update({
          where: {
            requestId_studentId: { requestId: id, studentId: actor.userId },
          },
          data: {
            status: dto.decision === 'CONFIRM' ? 'CONFIRMED' : 'DECLINED',
            isActive: dto.decision === 'CONFIRM',
            respondedAt: new Date(),
          },
        });
      });
      return await this.get(actor, id);
    } catch (error) {
      this.fail(error);
    }
  }

  private async isGraduated(client: Client, actor: Actor): Promise<boolean> {
    return (
      actor.role === 'STUDENT' &&
      (await graduatedStudentIds(client, [actor.userId])).size > 0
    );
  }

  private visibleWhere(
    actor: Actor,
    extra: Prisma.RegistrationRequestWhereInput,
  ): Prisma.RegistrationRequestWhereInput {
    const where = scopeToUniversity(actor.tenant, extra);
    if (actor.role === 'STUDENT') {
      return {
        ...where,
        OR: [
          { studentId: actor.userId },
          { members: { some: { studentId: actor.userId } } },
        ],
      };
    }
    if (actor.role === 'LECTURER') {
      return { ...where, preferredLecturerId: actor.userId };
    }
    return where;
  }

  /** Row-locks the request so concurrent reviews, withdrawals and resubmissions are serialized. */
  private async lock(
    tx: Client,
    tenant: TenantContext,
    id: string,
    nowait = false,
  ) {
    const query = Prisma.sql`
      SELECT "id" FROM "registration_requests"
       WHERE "id" = ${id}::uuid AND "university_id" = ${tenant.universityId}::uuid
         FOR UPDATE ${nowait ? Prisma.sql`NOWAIT` : Prisma.empty}`;
    const locked = nowait
      ? await lockProjectCreationRows<{ id: string }[]>(tx, query)
      : await tx.$queryRaw<{ id: string }[]>(query);
    if (locked.length === 0) {
      throw new NotFoundException();
    }
    return tx.registrationRequest.findUniqueOrThrow({
      where: { id },
      include: { members: true },
    });
  }

  /** Only the representative edits, resubmits or withdraws; other members get 403, outsiders 404. */
  private async assertRepresentative(
    tx: Client,
    row: { id: string; studentId: string },
    actor: Actor,
  ): Promise<void> {
    if (row.studentId === actor.userId) {
      return;
    }
    const member = await tx.registrationMember.findUnique({
      where: {
        requestId_studentId: { requestId: row.id, studentId: actor.userId },
      },
      select: { studentId: true },
    });
    throw member ? new ForbiddenException() : new NotFoundException();
  }

  private fail(error: unknown): never {
    if (isConflict(error)) {
      throw new CodedConflictException(ERROR_CODES.OPEN_REGISTRATION_EXISTS);
    }
    throw error;
  }
}
