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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentActor,
  CurrentTenant,
  Roles,
  type Actor,
  type TenantContext,
} from '../authorization/index.js';
import {
  CreateProjectDto,
  ProjectListQueryDto,
  RegistrationListQueryDto,
  ResubmitRegistrationDto,
  ReviewRegistrationDto,
  SubmitRegistrationDto,
} from './dto/projects.dto.js';
import {
  ProjectsService,
  type ProjectDetailView,
  type ProjectView,
} from './projects.service.js';
import {
  RegistrationsService,
  type Paged,
  type RegistrationDetailView,
  type RegistrationView,
} from './registrations.service.js';

const uuid = () => new ParseUUIDPipe();

@ApiTags('registrations')
@ApiBearerAuth()
@Controller('registrations')
export class RegistrationsController {
  constructor(
    @Inject(RegistrationsService)
    private readonly registrations: RegistrationsService,
  ) {}

  @Get('options')
  @Roles('STUDENT')
  @ApiOperation({
    summary: 'Terms open for registration and lecturers a student may prefer.',
  })
  options(@CurrentTenant() tenant: TenantContext) {
    return this.registrations.options(tenant);
  }

  @Get()
  @Roles('STUDENT', 'LECTURER', 'UNIVERSITY_ADMIN')
  @ApiOperation({
    summary: 'Registrations visible to the caller (role-scoped).',
  })
  list(
    @CurrentActor() actor: Actor,
    @Query() query: RegistrationListQueryDto,
  ): Promise<Paged<RegistrationView>> {
    return this.registrations.list(actor, query);
  }

  @Get(':id')
  @Roles('STUDENT', 'LECTURER', 'UNIVERSITY_ADMIN')
  @ApiOperation({ summary: 'Registration with its append-only history.' })
  get(
    @CurrentActor() actor: Actor,
    @Param('id', uuid()) id: string,
  ): Promise<RegistrationDetailView> {
    return this.registrations.get(actor, id);
  }

  @Post()
  @Roles('STUDENT')
  @ApiOperation({
    summary:
      'Submit a topic registration; pins the published workflow version.',
  })
  submit(
    @CurrentActor() actor: Actor,
    @Body() body: SubmitRegistrationDto,
  ): Promise<RegistrationDetailView> {
    return this.registrations.submit(actor, body);
  }

  @Post(':id/resubmit')
  @Roles('STUDENT')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resubmit after a revision was requested.' })
  resubmit(
    @CurrentActor() actor: Actor,
    @Param('id', uuid()) id: string,
    @Body() body: ResubmitRegistrationDto,
  ): Promise<RegistrationDetailView> {
    return this.registrations.resubmit(actor, id, body);
  }

  @Post(':id/review')
  @Roles('LECTURER', 'UNIVERSITY_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Approve (creates the project and its snapshot atomically), reject or request revision.',
  })
  review(
    @CurrentActor() actor: Actor,
    @Param('id', uuid()) id: string,
    @Body() body: ReviewRegistrationDto,
  ): Promise<RegistrationDetailView> {
    return this.registrations.review(actor, id, body);
  }
}

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  @Get()
  @Roles('STUDENT', 'LECTURER', 'UNIVERSITY_ADMIN')
  @ApiOperation({ summary: 'Projects visible to the caller (role-scoped).' })
  list(
    @CurrentActor() actor: Actor,
    @Query() query: ProjectListQueryDto,
  ): Promise<Paged<ProjectView>> {
    return this.projects.list(actor, query);
  }

  @Get(':id')
  @Roles('STUDENT', 'LECTURER', 'UNIVERSITY_ADMIN')
  @ApiOperation({ summary: 'Project with members and its workflow snapshot.' })
  get(
    @CurrentActor() actor: Actor,
    @Param('id', uuid()) id: string,
  ): Promise<ProjectDetailView> {
    return this.projects.get(actor, id);
  }

  @Post()
  @Roles('UNIVERSITY_ADMIN')
  @ApiOperation({
    summary:
      'Create a project directly (only when Topic Registration is not enabled in the published workflow).',
  })
  create(
    @CurrentActor() actor: Actor,
    @Body() body: CreateProjectDto,
  ): Promise<ProjectDetailView> {
    return this.projects.create(actor, body);
  }
}
