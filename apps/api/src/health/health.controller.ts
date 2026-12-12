import { Controller, Get, UseInterceptors } from '@nestjs/common';
import { NoStoreInterceptor } from './no-store.interceptor.js';
import {
  HealthService,
  type ApiHealth,
  type DatabaseHealth,
} from './health.service.js';

@Controller('health')
@UseInterceptors(NoStoreInterceptor)
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  getHealth(): ApiHealth {
    return this.healthService.getHealth();
  }

  @Get('db')
  checkDatabase(): Promise<DatabaseHealth> {
    return this.healthService.checkDatabase();
  }
}
