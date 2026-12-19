import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentTenant,
  Roles,
  type TenantContext,
} from '../authorization/index.js';
import type { UserView } from './accounts.service.js';
import {
  CreateTermDto,
  CreateUniversityUserDto,
  ResetPasswordDto,
  TermListQueryDto,
  UpdateTermDto,
  UpdateUserDto,
  UserListQueryDto,
  type Page,
} from './dto/administration.dto.js';
import {
  AcademicTermsService,
  type TermView,
} from './academic-terms.service.js';
import { UniversityUsersService } from './university-users.service.js';

const uuid = () => new ParseUUIDPipe();

/**
 * UNIVERSITY_ADMIN only. The university is taken from the authenticated principal
 * (CurrentTenant); no request carries a university identifier.
 */
@ApiTags('university-admin')
@ApiBearerAuth()
@Roles('UNIVERSITY_ADMIN')
@Controller('admin')
export class UniversityAdminController {
  constructor(
    @Inject(UniversityUsersService)
    private readonly users: UniversityUsersService,
    @Inject(AcademicTermsService) private readonly terms: AcademicTermsService,
  ) {}

  @Get('users')
  @ApiOperation({
    summary: "List lecturers and students of the caller's university.",
  })
  listUsers(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: UserListQueryDto,
  ): Promise<Page<UserView>> {
    return this.users.list(tenant, query);
  }

  @Post('users')
  @ApiOperation({
    summary:
      'Create a lecturer or student (must change password at first sign-in).',
  })
  createUser(
    @CurrentTenant() tenant: TenantContext,
    @Body() body: CreateUniversityUserDto,
  ): Promise<UserView> {
    return this.users.create(tenant, body);
  }

  @Get('users/:id')
  getUser(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid()) id: string,
  ): Promise<UserView> {
    return this.users.get(tenant, id);
  }

  @Patch('users/:id')
  updateUser(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid()) id: string,
    @Body() body: UpdateUserDto,
  ): Promise<UserView> {
    return this.users.update(tenant, id, body);
  }

  @Post('users/:id/deactivate')
  @HttpCode(HttpStatus.OK)
  deactivateUser(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid()) id: string,
  ): Promise<UserView> {
    return this.users.setActive(tenant, id, false);
  }

  @Post('users/:id/activate')
  @HttpCode(HttpStatus.OK)
  activateUser(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid()) id: string,
  ): Promise<UserView> {
    return this.users.setActive(tenant, id, true);
  }

  @Post('users/:id/reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  resetPassword(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid()) id: string,
    @Body() body: ResetPasswordDto,
  ): Promise<void> {
    return this.users.resetPassword(tenant, id, body.newPassword);
  }

  @Get('terms')
  listTerms(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: TermListQueryDto,
  ): Promise<Page<TermView>> {
    return this.terms.list(tenant, query);
  }

  @Post('terms')
  createTerm(
    @CurrentTenant() tenant: TenantContext,
    @Body() body: CreateTermDto,
  ): Promise<TermView> {
    return this.terms.create(tenant, body);
  }

  @Get('terms/:id')
  getTerm(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid()) id: string,
  ): Promise<TermView> {
    return this.terms.get(tenant, id);
  }

  @Patch('terms/:id')
  updateTerm(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid()) id: string,
    @Body() body: UpdateTermDto,
  ): Promise<TermView> {
    return this.terms.update(tenant, id, body);
  }
}
