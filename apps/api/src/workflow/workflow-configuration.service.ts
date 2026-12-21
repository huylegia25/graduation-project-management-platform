import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  scopeToUniversity,
  type TenantContext,
} from '../authorization/index.js';
import {
  ValidationFailedException,
  type ValidationDetail,
} from '../common/validation.js';
import { DatabaseService } from '../database/database.service.js';
import type { SaveWorkflowDraftDto } from './dto/workflow.dto.js';
import { validateSettings } from './settings-validator.js';

type Client = Prisma.TransactionClient;
type Status = 'DRAFT' | 'PUBLISHED' | 'SUPERSEDED';

export interface CatalogComponentView {
  key: string;
  version: number;
  displayName: string;
  description: string | null;
  settingsSchema: unknown;
}

export interface ConfigurationComponentView {
  key: string;
  definitionVersion: number;
  displayName: string;
  enabled: boolean;
  settings: unknown;
}

export interface ConfigurationView {
  id: string;
  termId: string;
  version: number;
  status: Status;
  createdBy: string;
  createdAt: Date;
  publishedBy: string | null;
  publishedAt: Date | null;
  components: ConfigurationComponentView[];
}

export interface TermWorkflowView {
  termId: string;
  termStatus: 'PLANNED' | 'ACTIVE' | 'CLOSED';
  draft: ConfigurationView | null;
  published: ConfigurationView | null;
  history: Pick<
    ConfigurationView,
    'id' | 'version' | 'status' | 'publishedAt' | 'createdAt'
  >[];
}

/** What a new project of the term would copy; Milestone 5 persists it per project. */
export interface WorkflowSnapshotSource {
  configurationId: string;
  configurationVersion: number;
  publishedAt: Date;
  components: Pick<
    ConfigurationComponentView,
    'key' | 'definitionVersion' | 'enabled' | 'settings'
  >[];
}

const withComponents = {
  components: {
    include: { definition: { select: { displayName: true } } },
    orderBy: { componentKey: 'asc' },
  },
} satisfies Prisma.WorkflowConfigurationInclude;

type ConfigurationRow = Prisma.WorkflowConfigurationGetPayload<{
  include: typeof withComponents;
}>;

const toView = (row: ConfigurationRow): ConfigurationView => ({
  id: row.id,
  termId: row.academicTermId,
  version: row.version,
  status: row.status,
  createdBy: row.createdById,
  createdAt: row.createdAt,
  publishedBy: row.publishedById,
  publishedAt: row.publishedAt,
  components: row.components.map((c) => ({
    key: c.componentKey,
    definitionVersion: c.definitionVersion,
    displayName: c.definition.displayName,
    enabled: c.isEnabled,
    settings: c.settings,
  })),
});

const isUnique = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  (error.code === 'P2002' || error.code === 'P2034');

/** Term-level workflow configuration of one university (tenant from context only). */
@Injectable()
export class WorkflowConfigurationService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  /** Active catalog definitions a university may select. */
  async catalog(): Promise<CatalogComponentView[]> {
    const rows = await this.database
      .getClient()
      .workflowComponentDefinition.findMany({
        where: { isActive: true },
        orderBy: { key: 'asc' },
      });
    return rows.map((row) => ({
      key: row.key,
      version: row.version,
      displayName: row.displayName,
      description: row.description,
      settingsSchema: row.settingsSchema,
    }));
  }

  async getForTerm(
    tenant: TenantContext,
    termId: string,
  ): Promise<TermWorkflowView> {
    const client = this.database.getClient();
    const term = await this.findTerm(client, tenant, termId);
    const rows = await client.workflowConfiguration.findMany({
      where: scopeToUniversity(tenant, { academicTermId: termId }),
      include: withComponents,
      orderBy: { version: 'desc' },
      take: 20,
    });
    const views = rows.map(toView);
    return {
      termId,
      termStatus: term.status,
      draft: views.find((v) => v.status === 'DRAFT') ?? null,
      published: views.find((v) => v.status === 'PUBLISHED') ?? null,
      history: views.map((v) => ({
        id: v.id,
        version: v.version,
        status: v.status,
        publishedAt: v.publishedAt,
        createdAt: v.createdAt,
      })),
    };
  }

  /** Creates the term's draft, or replaces the components of the existing draft. */
  async saveDraft(
    tenant: TenantContext,
    userId: string,
    termId: string,
    dto: SaveWorkflowDraftDto,
  ): Promise<ConfigurationView> {
    try {
      return await this.database.getClient().$transaction(async (tx) => {
        await this.findOpenTerm(tx, tenant, termId);
        const definitions = await tx.workflowComponentDefinition.findMany({
          where: { isActive: true },
        });
        const rows = this.validateInput(dto, definitions);

        const existing = await tx.workflowConfiguration.findFirst({
          where: scopeToUniversity(tenant, {
            academicTermId: termId,
            status: 'DRAFT' as const,
          }),
        });
        let configurationId: string;
        if (existing) {
          configurationId = existing.id;
          await tx.workflowConfigurationComponent.deleteMany({
            where: { configurationId },
          });
          await tx.workflowConfiguration.update({
            where: { id: configurationId },
            data: { updatedAt: new Date() },
          });
        } else {
          const latest = await tx.workflowConfiguration.aggregate({
            where: { academicTermId: termId },
            _max: { version: true },
          });
          const created = await tx.workflowConfiguration.create({
            data: {
              universityId: tenant.universityId,
              academicTermId: termId,
              version: (latest._max.version ?? 0) + 1,
              createdById: userId,
            },
          });
          configurationId = created.id;
        }
        await tx.workflowConfigurationComponent.createMany({
          data: rows.map((row) => ({ ...row, configurationId })),
        });
        return toView(
          await tx.workflowConfiguration.findUniqueOrThrow({
            where: { id: configurationId },
            include: withComponents,
          }),
        );
      });
    } catch (error) {
      if (isUnique(error)) {
        throw new ConflictException();
      }
      throw error;
    }
  }

  /** Publishes the draft; the previously published configuration becomes SUPERSEDED. */
  async publish(
    tenant: TenantContext,
    userId: string,
    termId: string,
  ): Promise<ConfigurationView> {
    try {
      return await this.database.getClient().$transaction(async (tx) => {
        await this.findOpenTerm(tx, tenant, termId);
        const draft = await tx.workflowConfiguration.findFirst({
          where: scopeToUniversity(tenant, {
            academicTermId: termId,
            status: 'DRAFT' as const,
          }),
          include: withComponents,
        });
        if (!draft) {
          throw new NotFoundException();
        }
        const active = await tx.workflowComponentDefinition.findMany({
          where: { isActive: true },
          select: { key: true, version: true },
        });
        const stale = draft.components.some(
          (c) =>
            !active.some(
              (d) =>
                d.key === c.componentKey && d.version === c.definitionVersion,
            ),
        );
        if (stale) {
          throw new ConflictException();
        }
        await tx.workflowConfiguration.updateMany({
          where: scopeToUniversity(tenant, {
            academicTermId: termId,
            status: 'PUBLISHED' as const,
          }),
          data: { status: 'SUPERSEDED' },
        });
        const result = await tx.workflowConfiguration.updateMany({
          where: scopeToUniversity(tenant, {
            id: draft.id,
            status: 'DRAFT' as const,
          }),
          data: {
            status: 'PUBLISHED',
            publishedById: userId,
            publishedAt: new Date(),
          },
        });
        if (result.count !== 1) {
          throw new ConflictException();
        }
        return toView(
          await tx.workflowConfiguration.findUniqueOrThrow({
            where: { id: draft.id },
            include: withComponents,
          }),
        );
      });
    } catch (error) {
      if (isUnique(error)) {
        throw new ConflictException();
      }
      throw error;
    }
  }

  /**
   * The published configuration a new project of the term would snapshot. Project
   * creation (Milestone 5) must call this inside its own transaction.
   */
  async resolveSnapshotSource(
    tenant: TenantContext,
    termId: string,
    client: Client = this.database.getClient(),
  ): Promise<WorkflowSnapshotSource> {
    await this.findTerm(client, tenant, termId);
    const source = await this.findSource(client, tenant, termId);
    if (!source) {
      throw new NotFoundException();
    }
    return source;
  }

  /** Published source of a term, or null when nothing is published (no throw). */
  findPublishedSource(
    tenant: TenantContext,
    termId: string,
    client: Client = this.database.getClient(),
  ): Promise<WorkflowSnapshotSource | null> {
    return this.findSource(client, tenant, termId);
  }

  /**
   * A specific configuration as a snapshot source. SUPERSEDED versions stay valid
   * (a registration pinned them while published); drafts never are.
   */
  findSourceById(
    tenant: TenantContext,
    termId: string,
    configurationId: string,
    client: Client = this.database.getClient(),
  ): Promise<WorkflowSnapshotSource | null> {
    return this.findSource(client, tenant, termId, configurationId);
  }

  private async findSource(
    client: Client,
    tenant: TenantContext,
    termId: string,
    configurationId?: string,
  ): Promise<WorkflowSnapshotSource | null> {
    const row = await client.workflowConfiguration.findFirst({
      where: scopeToUniversity(
        tenant,
        configurationId
          ? {
              id: configurationId,
              academicTermId: termId,
              status: { in: ['PUBLISHED', 'SUPERSEDED'] as Status[] },
            }
          : { academicTermId: termId, status: 'PUBLISHED' as const },
      ),
      select: {
        id: true,
        version: true,
        publishedAt: true,
        components: {
          orderBy: { componentKey: 'asc' },
          select: {
            componentKey: true,
            definitionVersion: true,
            isEnabled: true,
            settings: true,
          },
        },
      },
    });
    if (!row?.publishedAt) {
      return null;
    }
    return {
      configurationId: row.id,
      configurationVersion: row.version,
      publishedAt: row.publishedAt,
      components: row.components.map((c) => ({
        key: c.componentKey,
        definitionVersion: c.definitionVersion,
        enabled: c.isEnabled,
        settings: c.settings,
      })),
    };
  }

  private async findTerm(client: Client, tenant: TenantContext, id: string) {
    const term = await client.academicTerm.findFirst({
      where: scopeToUniversity(tenant, { id }),
      select: { id: true, status: true },
    });
    if (!term) {
      throw new NotFoundException();
    }
    return term;
  }

  /** Closed terms keep their last published workflow. */
  private async findOpenTerm(
    client: Client,
    tenant: TenantContext,
    id: string,
  ) {
    const term = await this.findTerm(client, tenant, id);
    if (term.status === 'CLOSED') {
      throw new ConflictException();
    }
    return term;
  }

  private validateInput(
    dto: SaveWorkflowDraftDto,
    definitions: { key: string; version: number; settingsSchema: unknown }[],
  ): {
    componentKey: string;
    definitionVersion: number;
    isEnabled: boolean;
    settings: Prisma.InputJsonValue | typeof Prisma.DbNull;
  }[] {
    const details: ValidationDetail[] = [];
    const seen = new Set<string>();
    const rows = dto.components.flatMap((input, index) => {
      const field = `components.${index}`;
      const definition = definitions.find((d) => d.key === input.key);
      if (!definition) {
        details.push({ field: `${field}.key`, rules: ['unknownComponent'] });
        return [];
      }
      if (seen.has(input.key)) {
        details.push({ field: `${field}.key`, rules: ['duplicateComponent'] });
        return [];
      }
      seen.add(input.key);
      const settings = input.settings ?? null;
      if (input.enabled && settings === null) {
        details.push({ field: `${field}.settings`, rules: ['required'] });
      }
      if (settings !== null) {
        for (const issue of validateSettings(
          definition.settingsSchema,
          settings,
        )) {
          details.push(
            issue.clientNamed
              ? { field: null, rules: [issue.rule] }
              : {
                  field: issue.path
                    ? `${field}.settings.${issue.path}`
                    : `${field}.settings`,
                  rules: [issue.rule],
                },
          );
        }
      }
      return [
        {
          componentKey: definition.key,
          definitionVersion: definition.version,
          isEnabled: input.enabled,
          settings: (settings ?? Prisma.DbNull) as
            Prisma.InputJsonValue | typeof Prisma.DbNull,
        },
      ];
    });
    if (details.length > 0) {
      throw new ValidationFailedException(details);
    }
    return rows;
  }
}
