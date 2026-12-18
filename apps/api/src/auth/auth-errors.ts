import {
  HttpException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuthenticationError } from '@nestjs/authentication';

/** A session family cannot be created: stale session_version or inactive account. */
export class SessionNotCreatableError extends Error {
  constructor() {
    super('The session cannot be created for the current account state.');
    this.name = 'SessionNotCreatableError';
  }
}

/** A refresh-token record the store refuses to persist (malformed or inconsistent). */
export class RefreshTokenRecordError extends Error {
  constructor(reason: string) {
    super(`Refresh token record rejected: ${reason}.`);
    this.name = 'RefreshTokenRecordError';
  }
}

const logger = new Logger('Auth');

/**
 * Infrastructure failures (database unreachable or not configured, pool or
 * timeout errors) fail closed as 503. Only the class name and code are logged,
 * never messages, which can contain connection details or submitted data.
 */
export function toUnavailable(error: unknown): unknown {
  if (
    error instanceof HttpException ||
    error instanceof AuthenticationError ||
    error instanceof SessionNotCreatableError
  ) {
    return error;
  }
  const name = error instanceof Error ? error.name : 'NonError';
  const code = (error as { code?: unknown } | null)?.code;
  logger.warn(
    `Authentication backend failure (${name}, code: ${typeof code === 'string' ? code : 'unknown'}).`,
  );
  return new ServiceUnavailableException();
}
