import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { WorkflowModule } from '../workflow/workflow.module.js';
import {
  ProjectsController,
  RegistrationsController,
} from './projects.controller.js';
import { ProjectsService } from './projects.service.js';
import { RegistrationsService } from './registrations.service.js';

/** Milestone 5: topic registration, projects and workflow snapshots. */
@Module({
  imports: [DatabaseModule, AuthModule, WorkflowModule],
  controllers: [RegistrationsController, ProjectsController],
  providers: [RegistrationsService, ProjectsService],
})
export class ProjectsModule {}
