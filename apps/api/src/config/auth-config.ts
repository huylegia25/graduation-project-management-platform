import type { AuthenticationModuleOptions } from '@nestjs/authentication';

/**
 * Authentication configuration (Milestone 2, S1). It is validated only when
 * loadAuthConfig() is called; nothing calls it at application startup yet, so
 * the API keeps booting without authentication variables until the module is
 * activated in a later stage.
 *
 * The lifetimes are approved policy and are deliberately not configurable.
 */
export const ACCESS_TOKEN_TTL = '15m';
export const REFRESH_TOKEN_TTL = '24h';
export const SESSION_ABSOLUTE_TTL = '7d';
export const JWT_ALGORITHM = 'HS256';

export const AUTH_JWT_SECRET = 'AUTH_JWT_SECRET';
export const AUTH_JWT_ISSUER = 'AUTH_JWT_ISSUER';
export const AUTH_JWT_AUDIENCE = 'AUTH_JWT_AUDIENCE';

const MIN_SECRET_BYTES = 32;
const MIN_DISTINCT_SECRET_CHARS = 12;
const MAX_CLAIM_LENGTH = 128;
const PLACEHOLDER_PATTERN =
  /change[-_ ]?me|placeholder|replace[-_ ]?me|your[-_ ]?secret|example|password|secret[-_ ]?key|<.*>/i;

export type AuthConfigProblem = 'missing' | 'invalid' | 'weak';

export interface AuthConfigIssue {
  variable: string;
  problem: AuthConfigProblem;
}

/**
 * Carries only variable names and problem kinds. Values are never included,
 * so the error is safe to log or surface during startup.
 */
export class AuthConfigError extends Error {
  readonly issues: readonly AuthConfigIssue[];

  constructor(issues: readonly AuthConfigIssue[]) {
    super(
      `Invalid authentication configuration: ${issues
        .map((issue) => `${issue.variable} (${issue.problem})`)
        .join(', ')}.`,
    );
    this.name = 'AuthConfigError';
    this.issues = issues;
  }
}

export interface AuthConfig {
  accessToken: NonNullable<AuthenticationModuleOptions['accessToken']> & {
    key: string;
    issuer: string;
    audience: string;
  };
  refreshToken: {
    ttl: typeof REFRESH_TOKEN_TTL;
    absoluteTtl: typeof SESSION_ABSOLUTE_TTL;
  };
}

function checkSecret(raw: string | undefined): AuthConfigProblem | undefined {
  if (raw === undefined || raw === '') {
    return 'missing';
  }
  if (raw !== raw.trim() || /\s/.test(raw)) {
    return 'invalid';
  }
  if (
    Buffer.byteLength(raw, 'utf8') < MIN_SECRET_BYTES ||
    new Set(raw).size < MIN_DISTINCT_SECRET_CHARS ||
    PLACEHOLDER_PATTERN.test(raw)
  ) {
    return 'weak';
  }
  return undefined;
}

function checkClaim(raw: string | undefined): AuthConfigProblem | undefined {
  if (raw === undefined || raw === '') {
    return 'missing';
  }
  if (raw !== raw.trim() || /\s/.test(raw) || raw.length > MAX_CLAIM_LENGTH) {
    return 'invalid';
  }
  return undefined;
}

export function loadAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
  const issues: AuthConfigIssue[] = [];
  const checks: [string, AuthConfigProblem | undefined][] = [
    [AUTH_JWT_SECRET, checkSecret(env[AUTH_JWT_SECRET])],
    [AUTH_JWT_ISSUER, checkClaim(env[AUTH_JWT_ISSUER])],
    [AUTH_JWT_AUDIENCE, checkClaim(env[AUTH_JWT_AUDIENCE])],
  ];
  for (const [variable, problem] of checks) {
    if (problem) {
      issues.push({ variable, problem });
    }
  }
  if (issues.length > 0) {
    throw new AuthConfigError(issues);
  }

  return {
    accessToken: {
      key: env[AUTH_JWT_SECRET] as string,
      alg: JWT_ALGORITHM,
      issuer: env[AUTH_JWT_ISSUER] as string,
      audience: env[AUTH_JWT_AUDIENCE] as string,
      ttl: ACCESS_TOKEN_TTL,
    },
    refreshToken: { ttl: REFRESH_TOKEN_TTL, absoluteTtl: SESSION_ABSOLUTE_TTL },
  };
}
