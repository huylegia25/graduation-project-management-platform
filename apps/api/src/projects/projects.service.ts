import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { scopeToUniversity, type Actor } from '../authorization/index.js';
import { CodedConflictException, ERROR_CODES } from '../common/error-codes.js';
import { DatabaseService } from '../database/database.service.js';
import { WorkflowConfigurationService } from '../workflow/workflow-configuration.service.js';
import { writeAudit } from './audit.js';
import { notifyProject } from './notify.js';
import type {
  CancelProjectDto,
  CreateProjectDto,
  ProjectListQueryDto,
} from './dto/projects.dto.js';
import { assertStudentsEligible, isTerminalProject } from './eligibility.js';
import { createProjectTransaction } from './project-creation-transaction.js';
import {
  assertTermOpen,
  createSnapshot,
  topicRules,
} from './project-workflow.js';
import type { Paged } from './registrations.service.js';

const include = {
  term: { select: { id: true, code: true, name: true, status: true } },
  cancelledBy: { select: { id: true, fullName: true } },
  completedBy: { select: { id: true, fullName: true } },
  students: {
    include: { student: { select: { id: true, fullName: true, email: true } } },
  },
  supervisors: {
    include: {
      lecturer: { select: { id: true, fullName: true, email: true } },
    },
  },
  snapshots: {
    include: { components: { orderBy: { componentKey: 'asc' } } },
  },
} satisfies Prisma.ProjectInclude;

type Row = Prisma.ProjectGetPayload<{ include: typeof include }>;

export interface ProjectView {
  id: string;
  title: string;
  description: string | null;
  status: string;
  source: string;
  term: { id: string; code: string; name: string; status: string };
  students: { id: string; fullName: string; email: string }[];
  supervisors: { id: string; fullName: string; email: string }[];
  workflowVersion: number | null;
  /** COMPLETED and CANCELLED projects accept no further academic submissions. */
  readOnly: boolean;
  cancellation: {
    cancelledAt: Date;
    reason: string;
    cancelledBy: { id: string; fullName: string } | null;
  } | null;
  completion: {
    completedAt: Date;
    completedBy: { id: string; fullName: string } | null;
  } | null;
  /** University Admin only: the project can be cancelled right now. */
  canCancel: boolean;
  createdAt: Date;
}

export interface ProjectDetailView extends ProjectView {
  workflowSnapshot: {
    sourceConfigurationId: string;
    configurationVersion: number;
    configurationPublishedAt: Date;
    createdAt: Date;
    components: {
      key: string;
      definitionVersion: number;
      enabled: boolean;
      settings: unknown;
    }[];
  } | null;
}

const toView = (row: Row, actor: Actor): ProjectView => ({
  id: row.id,
  title: row.title,
  description: row.description,
  status: row.status,
  source: row.source,
  term: row.term,
  students: row.students.map((s) => s.student),
  supervisors: row.supervisors.map((s) => s.lecturer),
  workflowVersion: row.snapshots[0]?.configurationVersion ?? null,
  readOnly: isTerminalProject(row.status),
  cancellation:
    row.status === 'CANCELLED' && row.cancelledAt && row.cancellationReason
      ? {
          cancelledAt: row.cancelledAt,
          reason: row.cancellationReason,
          cancelledBy: row.cancelledBy,
        }
      : null,
  completion: row.completedAt
    ? { completedAt: row.completedAt, completedBy: row.completedBy }
    : null,
  canCancel:
    actor.role === 'UNIVERSITY_ADMIN' && !isTerminalProject(row.status),
  createdAt: row.createdAt,
});

const toDetail = (row: Row, actor: Actor): ProjectDetailView => {
  const snapshot = row.snapshots[0];
  return {
    ...toView(row, actor),
    workflowSnapshot: snapshot
      ? {
          sourceConfigurationId: snapshot.sourceConfigurationId,
          configurationVersion: snapshot.configurationVersion,
          configurationPublishedAt: snapshot.configurationPublishedAt,
          createdAt: snapshot.createdAt,
          components: snapshot.components.map((c) => ({
            key: c.componentKey,
            definitionVersion: c.definitionVersion,
            enabled: c.isEnabled,
            settings: c.settings,
          })),
        }
      : null,
  };
};

/** Projects: role-scoped reads and direct creation by a university admin. */
@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(WorkflowConfigurationService)
    private readonly workflow: WorkflowConfigurationService,
  ) {}

  async list(
    actor: Actor,
    query: ProjectListQueryDto,
  ): Promise<Paged<ProjectView>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where = this.visibleWhere(actor, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.termId ? { academicTermId: query.termId } : {}),
    });
    const client = this.database.getClient();
    const [total, rows] = await Promise.all([
      client.project.count({ where }),
      client.project.findMany({
        where,
        include,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map((r) => toView(r, actor)), total, page, pageSize };
  }

  async get(actor: Actor, id: string): Promise<ProjectDetailView> {
    const row = await this.database.getClient().project.findFirst({
      where: this.visibleWhere(actor, { id }),
      include,
    });
    if (!row) {
      throw new NotFoundException();
    }
    return toDetail(row, actor);
  }

  /** Direct creation: only when Topic Registration is not enabled in the published workflow. */
  async create(
    actor: Actor,
    dto: CreateProjectDto,
  ): Promise<ProjectDetailView> {
    const { tenant } = actor;
    try {
      const createProject = async (tx: Prisma.TransactionClient) => {
        await assertTermOpen(tx, tenant, dto.termId);
        const source = await this.workflow.findPublishedSource(
          tenant,
          dto.termId,
          tx,
        );
        if (!source) {
          throw new CodedConflictException(ERROR_CODES.WORKFLOW_NOT_PUBLISHED);
        }
        if (topicRules(source.components).enabled) {
          throw new CodedConflictException(
            ERROR_CODES.DIRECT_CREATION_NOT_ALLOWED,
          );
        }
        const supervisorCount = await tx.user.count({
          where: scopeToUniversity(tenant, {
            id: { in: dto.supervisorIds },
            role: 'LECTURER' as const,
            isActive: true,
          }),
        });
        if (supervisorCount !== new Set(dto.supervisorIds).size) {
          throw new NotFoundException();
        }
        await assertStudentsEligible(tx, tenant, dto.studentIds, dto.termId, {
          checkProjectsAcrossTerms: true,
          crossTermRegistrationStudentIds: dto.studentIds,
          nowait: true,
        });
        const project = await tx.project.create({
          data: {
            universityId: tenant.universityId,
            academicTermId: dto.termId,
            title: dto.title,
            description: dto.description ?? null,
            source: 'ADMIN_CREATED',
            createdById: actor.userId,
            students: {
              create: dto.studentIds.map((studentId) => ({ studentId })),
            },
            supervisors: {
              create: dto.supervisorIds.map((lecturerId) => ({
                lecturerId,
              })),
            },
          },
          select: { id: true, universityId: true, academicTermId: true },
        });
        await createSnapshot(tx, project, source);
        return project.id;
      };
      const id = await createProjectTransaction(
        this.database.getClient(),
        createProject,
      );
      return await this.get(actor, id);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2002' || error.code === 'P2034')
      ) {
        throw new CodedConflictException(
          ERROR_CODES.STUDENT_ALREADY_HAS_PROJECT,
        );
      }
      throw error;
    }
  }

  /** Cancel an approved, non-terminal project (University Admin of the same university). */
  async cancel(
    actor: Actor,
    id: string,
    dto: CancelProjectDto,
  ): Promise<ProjectDetailView> {
    const { tenant } = actor;
    await this.database.getClient().$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "projects"
         WHERE "id" = ${id}::uuid AND "university_id" = ${tenant.universityId}::uuid
           FOR UPDATE`;
      if (locked.length === 0) {
        throw new NotFoundException();
      }
      const project = await tx.project.findUniqueOrThrow({
        where: { id },
        select: { status: true, academicTermId: true },
      });
      if (isTerminalProject(project.status)) {
        throw new CodedConflictException(ERROR_CODES.PROJECT_NOT_CANCELLABLE);
      }
      // Administrative cleanup exception: cancellation is allowed in a CLOSED term.
      await tx.project.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledById: actor.userId,
          cancellationReason: dto.reason,
        },
      });
      await writeAudit(tx, actor, {
        action: 'PROJECT_CANCELLED',
        entityType: 'project',
        entityId: id,
      });
      await notifyProject(tx, actor, id, 'Project cancelled.', true);
    });
    return this.get(actor, id);
  }

  private visibleWhere(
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
}
