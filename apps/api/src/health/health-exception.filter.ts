import {
  Catch,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { AllExceptionsFilter } from '../common/all-exceptions.filter.js';
import { HealthUnavailableException } from './health.service.js';

/**
 * Keeps the Milestone 0 contract of the health endpoints: the three explicit
 * 503 bodies are returned as-is; every other exception uses the standard
 * error format.
 */
@Catch()
export class HealthExceptionFilter implements ExceptionFilter {
  private readonly fallback = new AllExceptionsFilter();

  catch(exception: unknown, host: ArgumentsHost): void {
    if (exception instanceof HealthUnavailableException) {
      host
        .switchToHttp()
        .getResponse<Response>()
        .status(exception.getStatus())
        .json({ status: exception.healthStatus });
      return;
    }
    this.fallback.catch(exception, host);
  }
}
