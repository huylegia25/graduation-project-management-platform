import { ConflictException, ForbiddenException } from '@nestjs/common';

/** Stable machine-readable codes added to the standardized error body as `code`. */
export const ERROR_CODES = {
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
  WORKFLOW_NOT_PUBLISHED: 'WORKFLOW_NOT_PUBLISHED',
  TERM_CLOSED: 'TERM_CLOSED',
  REGISTRATION_NOT_AVAILABLE: 'REGISTRATION_NOT_AVAILABLE',
  DIRECT_CREATION_NOT_ALLOWED: 'DIRECT_CREATION_NOT_ALLOWED',
  STUDENT_ALREADY_HAS_PROJECT: 'STUDENT_ALREADY_HAS_PROJECT',
  OPEN_REGISTRATION_EXISTS: 'OPEN_REGISTRATION_EXISTS',
  REGISTRATION_NOT_REVIEWABLE: 'REGISTRATION_NOT_REVIEWABLE',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** 403 carrying a stable `code`; the filter, not the exception, chooses the text. */
export class CodedForbiddenException extends ForbiddenException {
  constructor(readonly errorCode: ErrorCode) {
    super();
  }
}

/** 409 carrying a stable code that tells the client which business rule blocked the request. */
export class CodedConflictException extends ConflictException {
  constructor(readonly errorCode: ErrorCode) {
    super();
  }
}
