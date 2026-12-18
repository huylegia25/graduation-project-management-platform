import { Controller, Get, UseFilters, UseInterceptors } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PublicRoute } from '../authorization/index.js';
import { HealthExceptionFilter } from './health-exception.filter.js';
import {
  ApiHealthResponse,
  DatabaseHealthResponse,
  DatabaseUnavailableResponse,
} from './health.dto.js';
import { NoStoreInterceptor } from './no-store.interceptor.js';
import {
  HealthService,
  type ApiHealth,
  type DatabaseHealth,
} from './health.service.js';

@ApiTags('health')
@PublicRoute()
@Controller('health')
@UseInterceptors(NoStoreInterceptor)
@UseFilters(HealthExceptionFilter)
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'API liveness (does not use the database)' })
  @ApiOkResponse({ type: ApiHealthResponse })
  getHealth(): ApiHealth {
    return this.healthService.getHealth();
  }

  @Get('db')
  @ApiOperation({ summary: 'Read-only database connectivity check' })
  @ApiOkResponse({ type: DatabaseHealthResponse })
  @ApiServiceUnavailableResponse({ type: DatabaseUnavailableResponse })
  checkDatabase(): Promise<DatabaseHealth> {
    return this.healthService.checkDatabase();
  }
}
