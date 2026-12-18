import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
  type ArgumentsHost,
} from '@nestjs/common';
import { IsInt, IsString, validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import {
  AllExceptionsFilter,
  buildErrorBody,
} from './all-exceptions.filter.js';
import {
  toValidationDetails,
  ValidationFailedException,
} from './validation.js';

describe('buildErrorBody', () => {
  it('replaces arbitrary HttpException messages with controlled text', () => {
    const body = buildErrorBody(
      new ForbiddenException('select * from users where password = 1'),
      '/api/v1/x',
    );
    expect(body).toMatchObject({
      statusCode: 403,
      error: 'Forbidden',
      path: '/api/v1/x',
    });
    expect(JSON.stringify(body)).not.toContain('select');
  });

  it('does not reflect the requested path in the message of a 404', () => {
    const body = buildErrorBody(
      new NotFoundException('Cannot GET /secret-token'),
      '/p',
    );
    expect(body.message).toBe('The resource was not found.');
  });

  it('maps unknown 4xx and non-HTTP errors safely', () => {
    expect(
      buildErrorBody(new BadRequestException({ any: 'object' }), '/').message,
    ).toBe('The request is invalid.');
    expect(buildErrorBody({ status: 418 }, '/').statusCode).toBe(418);
    expect(buildErrorBody({ status: 418 }, '/').message).toBe(
      'The request could not be processed.',
    );
  });

  it('returns a generic 500 for unexpected errors', () => {
    const error = Object.assign(new Error('relation "users" does not exist'), {
      code: '42P01',
      stack: 'at secret/path.ts',
    });
    const body = buildErrorBody(error, '/');
    expect(body).toMatchObject({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Internal server error.',
    });
    expect(JSON.stringify(body)).not.toMatch(/relation|42P01|secret/);
    expect(buildErrorBody('string thrown', '/').statusCode).toBe(500);
    expect(buildErrorBody({ status: 500 }, '/').statusCode).toBe(500);
  });
});

describe('AllExceptionsFilter', () => {
  function run(exception: unknown, originalUrl: string) {
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ originalUrl }),
        getResponse: () => ({ headersSent: false, status }),
      }),
    } as unknown as ArgumentsHost;
    new AllExceptionsFilter().catch(exception, host);
    return { status, body: json.mock.calls[0]?.[0] as Record<string, unknown> };
  }

  it('reports the pathname without the query string', () => {
    const { status, body } = run(
      new NotFoundException(),
      '/api/v1/nope?token=abc&x=1#frag',
    );
    expect(status).toHaveBeenCalledWith(404);
    expect(body.path).toBe('/api/v1/nope');
  });

  it('logs only the error class and code for unexpected errors', () => {
    const logged: string[] = [];
    const spy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation((message: unknown) => {
        logged.push(String(message));
      });
    run(Object.assign(new Error('password=hunter2'), { code: 'P2010' }), '/');
    spy.mockRestore();
    expect(logged).toEqual(['Unhandled error (Error, code: P2010).']);
  });
});

describe('validation details', () => {
  class Dto {
    @IsString() name!: string;
    @IsInt() age!: number;
  }

  it('contains property paths and rule names only', async () => {
    const dto = Object.assign(new Dto(), { name: 5, age: 'secret-value' });
    const details = toValidationDetails(await validate(dto));
    expect(details).toEqual([
      { field: 'name', rules: ['isString'] },
      { field: 'age', rules: ['isInt'] },
    ]);
    expect(JSON.stringify(details)).not.toContain('secret-value');
  });

  it('collapses unexpected properties without echoing their names', async () => {
    const dto = Object.assign(new Dto(), {
      name: 'a',
      age: 1,
      evil1: 1,
      evil2: 2,
    });
    const details = toValidationDetails(
      await validate(dto, { whitelist: true, forbidNonWhitelisted: true }),
    );
    expect(details).toEqual([{ field: null, rules: ['unexpectedProperty'] }]);
  });

  it('is rendered with the validation message and details', () => {
    const body = buildErrorBody(
      new ValidationFailedException([{ field: 'a', rules: ['isString'] }]),
      '/',
    );
    expect(body).toMatchObject({
      statusCode: 400,
      message: 'Validation failed',
      details: [{ field: 'a', rules: ['isString'] }],
    });
  });
});
