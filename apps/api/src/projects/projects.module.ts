import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { WorkflowModule } from '../workflow/workflow.module.js';
import { ACTIVITY_CLOCK } from './activity-context.js';
import { createDocumentStorage, DOCUMENT_STORAGE } from './document-storage.js';
import { ProgressReportsService } from './progress-reports.service.js';
import { ProjectActivitiesController } from './project-activities.controller.js';
import { ProjectCompletionController } from './project-completion.controller.js';
import { ProjectCompletionService } from './project-completion.service.js';
import { ProjectDocumentsService } from './project-documents.service.js';
import {
  ProjectsController,
  RegistrationsController,
} from './projects.controller.js';
import { ProjectsService } from './projects.service.js';
import { RegistrationsService } from './registrations.service.js';
import {
  REPORT_SCHEDULE_CUTOVER,
  REPORT_SCHEDULE_CUTOVER_MS,
} from './schedule.js';

/** Milestones 5-6: registration, projects, snapshots, progress reports and final documents. */
@Module({
  imports: [DatabaseModule, AuthModule, WorkflowModule],
  controllers: [
    RegistrationsController,
    ProjectsController,
    ProjectActivitiesController,
    ProjectCompletionController,
  ],
  providers: [
    RegistrationsService,
    ProjectsService,
    ProgressReportsService,
    ProjectDocumentsService,
    ProjectCompletionService,
    { provide: ACTIVITY_CLOCK, useValue: () => new Date() },
    {
      provide: REPORT_SCHEDULE_CUTOVER,
      useValue: () => REPORT_SCHEDULE_CUTOVER_MS,
    },
    { provide: DOCUMENT_STORAGE, useFactory: () => createDocumentStorage() },
  ],
})
export class ProjectsModule {}
