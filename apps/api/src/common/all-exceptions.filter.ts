import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ValidationFailedException } from './validation.js';
import {
  CodedConflictException,
  CodedServiceUnavailableException,
  CodedForbiddenException,
  type ErrorCode,
} from './error-codes.js';

export interface ErrorResponseBody {
  statusCode: number;
  error: string;
  message: string;
  code?: ErrorCode;
  details?: readonly unknown[];
  path: string;
  timestamp: string;
}

// Client-facing text is chosen here, never taken from the thrown exception, so
// internal messages (SQL, paths, upstream errors) cannot reach the response.
const REASONS: Record<number, { error: string; message: string }> = {
  400: { error: 'Bad Request', message: 'The request is invalid.' },
  401: { error: 'Unauthorized', message: 'Authentication is required.' },
  403: { error: 'Forbidden', message: 'Access to this resource is denied.' },
  404: { error: 'Not Found', message: 'The resource was not found.' },
  405: { error: 'Method Not Allowed', message: 'The method is not allowed.' },
  409: {
    error: 'Conflict',
    message: 'The request conflicts with the current state.',
  },
  413: {
    error: 'Payload Too Large',
    message: 'The request body is too large.',
  },
  415: {
    error: 'Unsupported Media Type',
    message: 'The media type is not supported.',
  },
  422: {
    error: 'Unprocessable Entity',
    message: 'The request could not be processed.',
  },
  429: { error: 'Too Many Requests', message: 'Too many requests.' },
};
const GENERIC_CLIENT = {
  error: 'Bad Request',
  message: 'The request could not be processed.',
};
const INTERNAL = {
  error: 'Internal Server Error',
  message: 'Internal server error.',
};

function statusOf(exception: unknown): number {
  if (exception instanceof HttpException) {
    return exception.getStatus();
  }
  // Errors raised by the body parser (for example malformed JSON) are not HttpExceptions.
  const status = (exception as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500
    ? status
    : 500;
}

function pathnameOf(request: Request): string {
  try {
    return new URL(request.originalUrl ?? request.url, 'http://localhost')
      .pathname;
  } catch {
    return '/';
  }
}

export function buildErrorBody(
  exception: unknown,
  path: string,
): ErrorResponseBody {
  const statusCode = statusOf(exception);
  const reason =
    statusCode >= 500
      ? INTERNAL
      : (REASONS[statusCode] ?? {
          ...GENERIC_CLIENT,
          error: GENERIC_CLIENT.error,
        });
  const body: ErrorResponseBody = {
    statusCode,
    error: reason.error,
    message: reason.message,
    path,
    timestamp: new Date().toISOString(),
  };
  if (
    exception instanceof CodedForbiddenException ||
    exception instanceof CodedConflictException ||
    exception instanceof CodedServiceUnavailableException
  ) {
    return { ...body, code: exception.errorCode };
  }
  if (exception instanceof ValidationFailedException) {
    return {
      ...body,
      message: 'Validation failed',
      details: exception.details,
    };
  }
  return body;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const body = buildErrorBody(exception, pathnameOf(request));

    if (body.statusCode >= 500) {
      // Only the error class and code are logged: messages and stacks can contain
      // SQL, connection details, or submitted data.
      const name = exception instanceof Error ? exception.name : 'NonError';
      const code = (exception as { code?: unknown } | null)?.code;
      this.logger.error(
        `Unhandled error (${name}, code: ${typeof code === 'string' ? code : 'unknown'}).`,
      );
    }

    if (response.headersSent) {
      return;
    }
    response.status(body.statusCode).json(body);
  }
}
