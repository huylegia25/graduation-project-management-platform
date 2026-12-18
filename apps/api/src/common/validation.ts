import {
  BadRequestException,
  ValidationPipe,
  type ValidationError,
} from '@nestjs/common';

export interface ValidationDetail {
  /** Declared DTO property path, or null for an unexpected (client-chosen) property. */
  readonly field: string | null;
  /** class-validator constraint names (static identifiers), never messages or values. */
  readonly rules: readonly string[];
}

export const VALIDATION_FAILED_MESSAGE = 'Validation failed';

/** 400 carrying sanitized details; the error filter renders it. */
export class ValidationFailedException extends BadRequestException {
  constructor(readonly details: readonly ValidationDetail[]) {
    super(VALIDATION_FAILED_MESSAGE);
  }
}

// Properties are client-controlled when they are rejected by the whitelist, so
// their names are never echoed back.
const UNEXPECTED_RULE = 'whitelistValidation';

function collect(
  errors: readonly ValidationError[],
  parent: string,
  out: ValidationDetail[],
): void {
  for (const error of errors) {
    const rules = Object.keys(error.constraints ?? {});
    const path = parent ? `${parent}.${error.property}` : error.property;
    if (rules.includes(UNEXPECTED_RULE)) {
      out.push({ field: null, rules: ['unexpectedProperty'] });
    } else if (rules.length > 0) {
      out.push({ field: path, rules });
    }
    if (error.children?.length) {
      collect(error.children, path, out);
    }
  }
}

export function toValidationDetails(
  errors: readonly ValidationError[],
): ValidationDetail[] {
  const details: ValidationDetail[] = [];
  collect(errors, '', details);
  // Several unexpected properties collapse into one entry.
  return details.filter(
    (detail, index) =>
      detail.field !== null ||
      details.findIndex((other) => other.field === null) === index,
  );
}

/**
 * Global pipe: unknown properties are rejected, no implicit type conversion
 * (DTOs declare conversions with @Type/@Transform), and error output contains
 * only property paths and rule names, so submitted values are never echoed.
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    transform: true,
    transformOptions: { enableImplicitConversion: false },
    stopAtFirstError: false,
    exceptionFactory: (errors) =>
      new ValidationFailedException(toValidationDetails(errors)),
  });
}
