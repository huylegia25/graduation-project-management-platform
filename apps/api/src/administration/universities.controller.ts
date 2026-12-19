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
import { Roles } from '../authorization/index.js';
import type { UserView } from './accounts.service.js';
import {
  CreateUniversityDto,
  NewAccountDto,
  PageQueryDto,
  ResetPasswordDto,
  UpdateUniversityDto,
  UpdateUserDto,
  type Page,
} from './dto/administration.dto.js';
import {
  UniversitiesService,
  type UniversityView,
} from './universities.service.js';

const uuid = () => new ParseUUIDPipe();

/**
 * PLATFORM_ADMIN only. Manages university records and University Admin accounts;
 * it exposes no lecturer, student or academic-term data of any university.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Roles('PLATFORM_ADMIN')
@Controller('platform')
export class UniversitiesController {
  constructor(
    @Inject(UniversitiesService)
    private readonly universities: UniversitiesService,
  ) {}

  @Get('universities')
  @ApiOperation({ summary: 'List universities (paged, searchable).' })
  list(@Query() query: PageQueryDto): Promise<Page<UniversityView>> {
    return this.universities.list(query);
  }

  @Post('universities')
  @ApiOperation({
    summary: 'Create a university together with its first University Admin.',
  })
  create(
    @Body() body: CreateUniversityDto,
  ): Promise<{ university: UniversityView; admin: UserView }> {
    return this.universities.create(body);
  }

  @Get('universities/:id')
  get(@Param('id', uuid()) id: string): Promise<UniversityView> {
    return this.universities.get(id);
  }

  @Patch('universities/:id')
  rename(
    @Param('id', uuid()) id: string,
    @Body() body: UpdateUniversityDto,
  ): Promise<UniversityView> {
    return this.universities.rename(id, body.name);
  }

  @Post('universities/:id/deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Deactivate a university and end its users' sessions.",
  })
  deactivate(@Param('id', uuid()) id: string): Promise<UniversityView> {
    return this.universities.setActive(id, false);
  }

  @Post('universities/:id/activate')
  @HttpCode(HttpStatus.OK)
  activate(@Param('id', uuid()) id: string): Promise<UniversityView> {
    return this.universities.setActive(id, true);
  }

  @Get('universities/:id/admins')
  listAdmins(
    @Param('id', uuid()) id: string,
    @Query() query: PageQueryDto,
  ): Promise<Page<UserView>> {
    return this.universities.listAdmins(id, query);
  }

  @Post('universities/:id/admins')
  @ApiOperation({
    summary:
      'Create a University Admin (must change password at first sign-in).',
  })
  createAdmin(
    @Param('id', uuid()) id: string,
    @Body() body: NewAccountDto,
  ): Promise<UserView> {
    return this.universities.createAdmin(id, body);
  }

  @Patch('university-admins/:userId')
  updateAdmin(
    @Param('userId', uuid()) userId: string,
    @Body() body: UpdateUserDto,
  ): Promise<UserView> {
    return this.universities.updateAdmin(userId, body);
  }

  @Post('university-admins/:userId/deactivate')
  @HttpCode(HttpStatus.OK)
  deactivateAdmin(@Param('userId', uuid()) userId: string): Promise<UserView> {
    return this.universities.setAdminActive(userId, false);
  }

  @Post('university-admins/:userId/activate')
  @HttpCode(HttpStatus.OK)
  activateAdmin(@Param('userId', uuid()) userId: string): Promise<UserView> {
    return this.universities.setAdminActive(userId, true);
  }

  @Post('university-admins/:userId/reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Set a temporary password and end all sessions of the admin.',
  })
  resetAdminPassword(
    @Param('userId', uuid()) userId: string,
    @Body() body: ResetPasswordDto,
  ): Promise<void> {
    return this.universities.resetAdminPassword(userId, body.newPassword);
  }
}
