import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentTenant,
  CurrentUserId,
  Roles,
  type TenantContext,
} from '../authorization/index.js';
import { SaveWorkflowDraftDto } from './dto/workflow.dto.js';
import {
  WorkflowConfigurationService,
  type CatalogComponentView,
  type ConfigurationView,
  type TermWorkflowView,
  type WorkflowSnapshotSource,
} from './workflow-configuration.service.js';

const uuid = () => new ParseUUIDPipe();

/** UNIVERSITY_ADMIN only; the university comes from the authenticated principal. */
@ApiTags('workflow')
@ApiBearerAuth()
@Roles('UNIVERSITY_ADMIN')
@Controller('admin')
export class WorkflowController {
  constructor(
    @Inject(WorkflowConfigurationService)
    private readonly workflow: WorkflowConfigurationService,
  ) {}

  @Get('workflow/catalog')
  @ApiOperation({
    summary: 'Predefined workflow components available for selection.',
  })
  catalog(): Promise<CatalogComponentView[]> {
    return this.workflow.catalog();
  }

  @Get('terms/:termId/workflow')
  @ApiOperation({
    summary: 'Draft, published configuration and history of a term.',
  })
  get(
    @CurrentTenant() tenant: TenantContext,
    @Param('termId', uuid()) termId: string,
  ): Promise<TermWorkflowView> {
    return this.workflow.getForTerm(tenant, termId);
  }

  @Put('terms/:termId/workflow/draft')
  @ApiOperation({
    summary: 'Create the term draft or replace its components.',
  })
  saveDraft(
    @CurrentTenant() tenant: TenantContext,
    @CurrentUserId() userId: string,
    @Param('termId', uuid()) termId: string,
    @Body() body: SaveWorkflowDraftDto,
  ): Promise<ConfigurationView> {
    return this.workflow.saveDraft(tenant, userId, termId, body);
  }

  @Post('terms/:termId/workflow/draft/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Publish the draft. It then applies to newly created projects of the term.',
  })
  publish(
    @CurrentTenant() tenant: TenantContext,
    @CurrentUserId() userId: string,
    @Param('termId', uuid()) termId: string,
  ): Promise<ConfigurationView> {
    return this.workflow.publish(tenant, userId, termId);
  }

  @Get('terms/:termId/workflow/snapshot-preview')
  @ApiOperation({
    summary:
      'Workflow snapshot a project created now in this term would receive.',
  })
  snapshotPreview(
    @CurrentTenant() tenant: TenantContext,
    @Param('termId', uuid()) termId: string,
  ): Promise<WorkflowSnapshotSource> {
    return this.workflow.resolveSnapshotSource(tenant, termId);
  }
}
