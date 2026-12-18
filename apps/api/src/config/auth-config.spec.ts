import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthConfigError, loadAuthConfig } from './auth-config.js';

const secret = randomBytes(48).toString('base64url');
const valid = (): NodeJS.ProcessEnv => ({
  AUTH_JWT_SECRET: secret,
  AUTH_JWT_ISSUER: 'gpm-api-test',
  AUTH_JWT_AUDIENCE: 'gpm-web-test',
});

function issuesOf(env: NodeJS.ProcessEnv): string[] {
  try {
    loadAuthConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(AuthConfigError);
    return (error as AuthConfigError).issues.map(
      (i) => `${i.variable}:${i.problem}`,
    );
  }
  return [];
}

describe('loadAuthConfig', () => {
  it('returns the approved token policy for a valid environment', () => {
    const config = loadAuthConfig(valid());
    expect(config.accessToken).toEqual({
      key: secret,
      alg: 'HS256',
      issuer: 'gpm-api-test',
      audience: 'gpm-web-test',
      ttl: '15m',
    });
    expect(config.refreshToken).toEqual({ ttl: '24h', absoluteTtl: '7d' });
  });

  it('is accepted by the pinned authentication module as accessToken options', () => {
    expect(() =>
      AuthenticationModule.forRoot({
        ...loadAuthConfig(valid()),
        globalGuard: false,
      } as never),
    ).not.toThrow();
  });

  it('reports every missing variable by name only', () => {
    expect(issuesOf({})).toEqual([
      'AUTH_JWT_SECRET:missing',
      'AUTH_JWT_ISSUER:missing',
      'AUTH_JWT_AUDIENCE:missing',
    ]);
    expect(issuesOf({ ...valid(), AUTH_JWT_SECRET: '' })).toEqual([
      'AUTH_JWT_SECRET:missing',
    ]);
  });

  it.each([
    ['too short', 'a1B2c3D4e5F6g7H8'],
    ['31 bytes', 'abcdefghijklmnopqrstuvwxyz01234'],
    ['a single repeated character', 'x'.repeat(64)],
    ['a repeating pattern', 'abab'.repeat(16)],
    ['a placeholder', 'please-change-me-to-a-long-random-value-0123'],
  ])('rejects a weak secret: %s', (_label, weak) => {
    expect(issuesOf({ ...valid(), AUTH_JWT_SECRET: weak })).toEqual([
      'AUTH_JWT_SECRET:weak',
    ]);
  });

  it('rejects a secret with whitespace as invalid', () => {
    expect(issuesOf({ ...valid(), AUTH_JWT_SECRET: ` ${secret}` })).toEqual([
      'AUTH_JWT_SECRET:invalid',
    ]);
    expect(
      issuesOf({ ...valid(), AUTH_JWT_SECRET: `${secret} ${secret}` }),
    ).toEqual(['AUTH_JWT_SECRET:invalid']);
  });

  it.each(['has space', ' padded', 'x'.repeat(129)])(
    'rejects an invalid issuer or audience: %#',
    (value) => {
      expect(
        issuesOf({
          ...valid(),
          AUTH_JWT_ISSUER: value,
          AUTH_JWT_AUDIENCE: value,
        }),
      ).toEqual(['AUTH_JWT_ISSUER:invalid', 'AUTH_JWT_AUDIENCE:invalid']);
    },
  );

  it('never includes configuration values in the error', () => {
    const weak = 'Zz9-supersecretvalue-0123456789-abc';
    try {
      loadAuthConfig({ ...valid(), AUTH_JWT_SECRET: weak.slice(0, 20) });
      expect.unreachable();
    } catch (error) {
      const text = JSON.stringify(error) + String((error as Error).message);
      expect(text).not.toContain(weak.slice(0, 20));
      expect(text).not.toContain('gpm-api-test');
    }
  });
});
