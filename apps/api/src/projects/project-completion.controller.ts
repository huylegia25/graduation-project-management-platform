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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor, Roles, type Actor } from '../authorization/index.js';
import { RecordEvaluationDto } from './dto/activities.dto.js';
import {
  ProjectCompletionService,
  type CompletionView,
} from './project-completion.service.js';

const uuid = () => new ParseUUIDPipe();

@ApiTags('project-completion')
@ApiBearerAuth()
@Controller('projects/:projectId')
export class ProjectCompletionController {
  constructor(
    @Inject(ProjectCompletionService)
    private readonly completion: ProjectCompletionService,
  ) {}

  @Get('completion')
  @Roles('STUDENT', 'LECTURER', 'UNIVERSITY_ADMIN')
  @ApiOperation({
    summary:
      'Evaluation, confirmations and the completion requirements that apply to the project snapshot.',
  })
  get(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
  ): Promise<CompletionView> {
    return this.completion.get(actor, projectId);
  }

  @Post('evaluations')
  @Roles('UNIVERSITY_ADMIN')
  @ApiOperation({
    summary:
      'Record the official evaluation (append-only; a correction is a new version).',
  })
  evaluate(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
    @Body() body: RecordEvaluationDto,
  ): Promise<CompletionView> {
    return this.completion.recordEvaluation(actor, projectId, body);
  }

  @Post('completion/confirm')
  @Roles('STUDENT', 'LECTURER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'A project student or supervising lecturer confirms completion (once).',
  })
  confirm(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
  ): Promise<CompletionView> {
    return this.completion.confirm(actor, projectId);
  }

  @Post('complete')
  @Roles('UNIVERSITY_ADMIN')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Complete the project when every requirement of its workflow snapshot is met (409 otherwise).',
  })
  complete(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
  ): Promise<CompletionView> {
    return this.completion.complete(actor, projectId);
  }
}
