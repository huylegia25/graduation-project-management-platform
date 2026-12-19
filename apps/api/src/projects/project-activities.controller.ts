import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  StreamableFile,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, Roles, type Actor } from '../authorization/index.js';
import { ReviewSubmissionDto, SubmitReportDto } from './dto/activities.dto.js';
import {
  ProjectDocumentsService,
  type DocumentsView,
  type DocumentView,
} from './project-documents.service.js';
import {
  ProgressReportsService,
  type ProgressView,
  type ReportView,
} from './progress-reports.service.js';

const uuid = () => new ParseUUIDPipe();

/** Reads the raw request body, stopping as soon as it exceeds `maxBytes`. */
async function readBody(request: Request, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > maxBytes) {
      throw new PayloadTooLargeException();
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

@ApiTags('project-activities')
@ApiBearerAuth()
@Controller('projects/:projectId')
export class ProjectActivitiesController {
  constructor(
    @Inject(ProgressReportsService)
    private readonly reports: ProgressReportsService,
    @Inject(ProjectDocumentsService)
    private readonly documents: ProjectDocumentsService,
  ) {}

  @Get('progress-reports')
  @Roles('STUDENT', 'LECTURER', 'UNIVERSITY_ADMIN')
  @ApiOperation({
    summary:
      'Reporting periods (from the project workflow snapshot) with their reports and review history.',
  })
  listReports(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
  ): Promise<ProgressView> {
    return this.reports.list(actor, projectId);
  }

  @Post('progress-reports')
  @Roles('STUDENT')
  @ApiOperation({
    summary:
      'Submit the report of a period, or resubmit it after a revision was requested.',
  })
  submitReport(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
    @Body() body: SubmitReportDto,
  ): Promise<ReportView> {
    return this.reports.submit(actor, projectId, body);
  }

  @Post('progress-reports/:reportId/review')
  @Roles('LECTURER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'A supervising lecturer approves a report or requests a revision.',
  })
  reviewReport(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
    @Param('reportId', uuid()) reportId: string,
    @Body() body: ReviewSubmissionDto,
  ): Promise<ReportView> {
    return this.reports.review(actor, projectId, reportId, body);
  }

  @Get('documents')
  @Roles('STUDENT', 'LECTURER', 'UNIVERSITY_ADMIN')
  @ApiOperation({
    summary: 'Final document versions with their review history.',
  })
  listDocuments(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
  ): Promise<DocumentsView> {
    return this.documents.list(actor, projectId);
  }

  @Post('documents')
  @Roles('STUDENT')
  @ApiOperation({
    summary:
      'Upload a new document version. Body: the raw file (application/octet-stream); the name is passed as ?filename=.',
  })
  uploadDocument(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
    @Query('filename') filename: string | undefined,
    @Req() request: Request,
  ): Promise<DocumentView> {
    if (!request.is('application/octet-stream')) {
      throw new UnsupportedMediaTypeException();
    }
    return this.documents.upload(
      actor,
      projectId,
      typeof filename === 'string' ? filename : '',
      (maxBytes) => readBody(request, maxBytes),
    );
  }

  @Get('documents/:documentId/download')
  @Roles('STUDENT', 'LECTURER', 'UNIVERSITY_ADMIN')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({
    summary: 'Download one document version (project-scoped authorization).',
  })
  async download(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
    @Param('documentId', uuid()) documentId: string,
  ): Promise<StreamableFile> {
    const file = await this.documents.download(actor, projectId, documentId);
    return new StreamableFile(file.bytes, {
      type: file.contentType,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    });
  }

  @Post('documents/:documentId/review')
  @Roles('LECTURER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'A supervising lecturer approves a document or requests a new version.',
  })
  reviewDocument(
    @CurrentActor() actor: Actor,
    @Param('projectId', uuid()) projectId: string,
    @Param('documentId', uuid()) documentId: string,
    @Body() body: ReviewSubmissionDto,
  ): Promise<DocumentView> {
    return this.documents.review(actor, projectId, documentId, body);
  }
}
