import { describe, expect, it } from 'vitest';
import { isSwaggerEnabled } from './swagger.js';

const env = (vars: Record<string, string>): NodeJS.ProcessEnv => vars;

describe('isSwaggerEnabled', () => {
  it.each([
    ['Vercel Production', { VERCEL: '1', VERCEL_ENV: 'production' }, false],
    [
      'Vercel Production even with a local opt-in',
      {
        VERCEL_ENV: 'production',
        SWAGGER_ENABLED: 'true',
        NODE_ENV: 'development',
      },
      false,
    ],
    ['Vercel Preview', { VERCEL_ENV: 'preview' }, true],
    [
      'Vercel Preview built with NODE_ENV=production',
      { VERCEL_ENV: 'preview', NODE_ENV: 'production' },
      true,
    ],
    ['vercel dev', { VERCEL_ENV: 'development' }, true],
    ['unknown Vercel environment', { VERCEL_ENV: 'staging' }, false],
    [
      'Vercel without VERCEL_ENV',
      { VERCEL: '1', NODE_ENV: 'development' },
      false,
    ],
    ['local NODE_ENV=development', { NODE_ENV: 'development' }, true],
    ['local NODE_ENV=test', { NODE_ENV: 'test' }, true],
    ['local explicit opt-in', { SWAGGER_ENABLED: 'true' }, true],
    ['local NODE_ENV=production', { NODE_ENV: 'production' }, false],
    [
      'local NODE_ENV=production with opt-in still follows the opt-in',
      { NODE_ENV: 'production', SWAGGER_ENABLED: 'true' },
      true,
    ],
    ['nothing configured', {}, false],
    ['opt-in with another value', { SWAGGER_ENABLED: '1' }, false],
  ])('%s', (_name, vars, expected) => {
    expect(isSwaggerEnabled(env(vars))).toBe(expected);
  });
});
