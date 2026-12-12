import { Controller, Get } from '@nestjs/common';
import {
  HealthService,
  type ApiHealth,
  type DatabaseHealth,
} from './health.service.js';

@Controller('health')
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
