import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  CurrentActor,
  Roles,
  scopeToUniversity,
  type Actor,
} from '../authorization/index.js';
import { DatabaseService } from '../database/database.service.js';

class InboxQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 100_000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;
}

const PAGE_SIZE = 10;

class NotificationView {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  subject!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  readAt!: Date | null;
}

class InboxView {
  @ApiProperty({ type: [NotificationView] })
  items!: NotificationView[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty({ example: PAGE_SIZE })
  pageSize!: number;
}

@ApiTags('notifications')
@ApiBearerAuth()
@Roles('UNIVERSITY_ADMIN', 'LECTURER', 'STUDENT')
@Controller('notifications')
export class NotificationsController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'List the signed-in recipient’s notifications, newest first.',
  })
  @ApiOkResponse({ type: InboxView })
  async list(
    @CurrentActor() actor: Actor,
    @Query() query: InboxQueryDto,
  ): Promise<InboxView> {
    const page = query.page ?? 1;
    const client = this.database.getClient();
    const where = scopeToUniversity(actor.tenant, {
      recipientId: actor.userId,
    });
    const [items, total] = await client.$transaction([
      client.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          subject: true,
          message: true,
          createdAt: true,
          readAt: true,
        },
      }),
      client.notification.count({ where }),
    ]);
    return { items, total, page, pageSize: PAGE_SIZE };
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Mark one of the signed-in recipient’s notifications as read.',
  })
  @ApiNotFoundResponse({
    description: 'The notification is outside the caller’s inbox or missing.',
  })
  async markRead(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const notifications = this.database.getClient().notification;
    const where = scopeToUniversity(actor.tenant, {
      id,
      recipientId: actor.userId,
    });
    const { count } = await notifications.updateMany({
      where: { ...where, readAt: null },
      data: { readAt: new Date() },
    });
    if (
      count === 0 &&
      !(await notifications.findFirst({ where, select: { id: true } }))
    ) {
      throw new NotFoundException();
    }
  }
}
