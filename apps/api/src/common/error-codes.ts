import { ForbiddenException } from '@nestjs/common';

/** Stable machine-readable codes added to the standardized error body as `code`. */
export const ERROR_CODES = {
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** 403 carrying a stable `code`; the filter, not the exception, chooses the text. */
export class CodedForbiddenException extends ForbiddenException {
  constructor(readonly errorCode: ErrorCode) {
    super();
  }
}
