import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DatabaseConfigurationError } from '../database/database-ssl.js';
import { DatabaseService } from '../database/database.service.js';

export interface ApiHealth {
  status: 'ok';
  service: 'api';
  timestamp: string;
}

export interface DatabaseHealth {
  status: 'ok';
}

export type DatabaseUnavailableStatus =
  'unavailable' | 'not_configured' | 'disabled';

/** 503 whose body is exactly `{ status }`; see HealthExceptionFilter. */
export class HealthUnavailableException extends ServiceUnavailableException {
  constructor(readonly healthStatus: DatabaseUnavailableStatus) {
    super({ status: healthStatus });
  }
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly database: DatabaseService) {}

  getHealth(): ApiHealth {
    return {
      status: 'ok',
      service: 'api',
      timestamp: new Date().toISOString(),
    };
  }

  async checkDatabase(): Promise<DatabaseHealth> {
    // Diagnostics stay off in Production until a Production database and an
    // access policy are approved (see docs/OPEN_QUESTIONS.md).
    if (process.env.VERCEL_ENV === 'production') {
      throw this.unavailable('disabled');
    }

    try {
      await this.database.ping();
      return { status: 'ok' };
    } catch (error) {
      if (error instanceof DatabaseConfigurationError) {
        throw this.unavailable('not_configured');
      }
      // Only the error code is logged; messages may contain connection details.
      const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
      this.logger.warn(`Database connectivity check failed (code: ${code}).`);
      throw this.unavailable('unavailable');
    }
  }

  private unavailable(status: DatabaseUnavailableStatus) {
    return new HealthUnavailableException(status);
  }
}
