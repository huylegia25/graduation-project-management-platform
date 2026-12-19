import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { AccountsService } from './accounts.service.js';
import { AcademicTermsService } from './academic-terms.service.js';
import { UniversitiesController } from './universities.controller.js';
import { UniversitiesService } from './universities.service.js';
import { UniversityAdminController } from './university-admin.controller.js';
import { UniversityUsersService } from './university-users.service.js';

/** Milestone 3: university, account and academic-term administration. */
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [UniversitiesController, UniversityAdminController],
  providers: [
    AccountsService,
    UniversitiesService,
    UniversityUsersService,
    AcademicTermsService,
  ],
})
export class AdministrationModule {}
