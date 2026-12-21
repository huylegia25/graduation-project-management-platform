import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';

/** Stable machine-readable codes added to the standardized error body as `code`. */
export const ERROR_CODES = {
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
  WORKFLOW_NOT_PUBLISHED: 'WORKFLOW_NOT_PUBLISHED',
  TERM_CLOSED: 'TERM_CLOSED',
  TERM_DATE_OVERLAP: 'TERM_DATE_OVERLAP',
  TERM_EXPIRED: 'TERM_EXPIRED',
  TERM_ACTIVATION_NOT_ALLOWED: 'TERM_ACTIVATION_NOT_ALLOWED',
  REGISTRATION_NOT_AVAILABLE: 'REGISTRATION_NOT_AVAILABLE',
  DIRECT_CREATION_NOT_ALLOWED: 'DIRECT_CREATION_NOT_ALLOWED',
  STUDENT_ALREADY_HAS_PROJECT: 'STUDENT_ALREADY_HAS_PROJECT',
  OPEN_REGISTRATION_EXISTS: 'OPEN_REGISTRATION_EXISTS',
  REGISTRATION_NOT_REVIEWABLE: 'REGISTRATION_NOT_REVIEWABLE',
  REGISTRATION_NOT_WITHDRAWABLE: 'REGISTRATION_NOT_WITHDRAWABLE',
  MEMBER_RESPONSE_NOT_ALLOWED: 'MEMBER_RESPONSE_NOT_ALLOWED',
  MEMBERS_NOT_CONFIRMED: 'MEMBERS_NOT_CONFIRMED',
  STUDENT_GRADUATED: 'STUDENT_GRADUATED',
  PROJECT_NOT_CANCELLABLE: 'PROJECT_NOT_CANCELLABLE',
  PROJECT_READ_ONLY: 'PROJECT_READ_ONLY',
  COMPONENT_DISABLED: 'COMPONENT_DISABLED',
  REPORT_PERIOD_NOT_AVAILABLE: 'REPORT_PERIOD_NOT_AVAILABLE',
  REPORT_PERIOD_CLOSED: 'REPORT_PERIOD_CLOSED',
  REPORT_NOT_REVISABLE: 'REPORT_NOT_REVISABLE',
  SUBMISSION_NOT_REVIEWABLE: 'SUBMISSION_NOT_REVIEWABLE',
  DOCUMENT_UPLOAD_NOT_ALLOWED: 'DOCUMENT_UPLOAD_NOT_ALLOWED',
  STORAGE_NOT_CONFIGURED: 'STORAGE_NOT_CONFIGURED',
  COMPLETION_REQUIREMENTS_NOT_MET: 'COMPLETION_REQUIREMENTS_NOT_MET',
  CONFIRMATION_NOT_REQUIRED: 'CONFIRMATION_NOT_REQUIRED',
  CONFIRMATION_ALREADY_RECORDED: 'CONFIRMATION_ALREADY_RECORDED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** 403 carrying a stable `code`; the filter, not the exception, chooses the text. */
export class CodedForbiddenException extends ForbiddenException {
  constructor(readonly errorCode: ErrorCode) {
    super();
  }
}

/** 503 carrying a stable code (for example storage that is not configured in this environment). */
export class CodedServiceUnavailableException extends ServiceUnavailableException {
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
