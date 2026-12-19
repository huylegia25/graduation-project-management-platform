import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { WorkflowConfigurationService } from './workflow-configuration.service.js';
import { WorkflowController } from './workflow.controller.js';

/** Milestone 4: workflow component catalog and term-level configuration. */
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [WorkflowController],
  providers: [WorkflowConfigurationService],
  exports: [WorkflowConfigurationService],
})
export class WorkflowModule {}
