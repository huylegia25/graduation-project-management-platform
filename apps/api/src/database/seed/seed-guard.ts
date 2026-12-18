/** Raised when the seed must not run; messages never contain values. */
export class SeedGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedGuardError';
  }
}

export interface SeedTarget {
  readonly connectionString: string;
  readonly host: string;
  readonly port: string;
  readonly maskedRef: string;
}

const REF_PATTERN = /^[a-z0-9]{20}$/;
const POOLER_HOST_PATTERN = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/;
const SESSION_POOLER_PORT = '5432';
const TRANSACTION_POOLER_PORT = '6543';

/** Accepts no arguments (dry run) or exactly `--apply`. */
export function parseSeedArgs(argv: readonly string[]): { apply: boolean } {
  if (argv.length === 0) {
    return { apply: false };
  }
  if (argv.length === 1 && argv[0] === '--apply') {
    return { apply: true };
  }
  throw new SeedGuardError('Usage: run.js [--apply]');
}

function refFromUrl(raw: string, name: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SeedGuardError(`${name} is not a valid connection URL.`);
  }
  const user = decodeURIComponent(url.username);
  const dot = user.indexOf('.');
  return dot === -1 ? '' : user.slice(dot + 1);
}

/**
 * Fail-closed check of the seed target. The seed may only run against the
 * Supabase Development project named in SEED_EXPECTED_PROJECT_REF, through the
 * session pooler (DIRECT_URL). There is deliberately no loopback exception.
 */
export function assertSeedTarget(env: NodeJS.ProcessEnv): SeedTarget {
  if (env.NODE_ENV === 'production') {
    throw new SeedGuardError('Refusing to seed when NODE_ENV is production.');
  }
  if (env.VERCEL || env.VERCEL_ENV) {
    throw new SeedGuardError('Refusing to seed from a Vercel environment.');
  }

  const expected = env.SEED_EXPECTED_PROJECT_REF?.trim() ?? '';
  if (!REF_PATTERN.test(expected)) {
    throw new SeedGuardError(
      'SEED_EXPECTED_PROJECT_REF must be set to the 20-character Supabase Development project reference.',
    );
  }

  const direct = env.DIRECT_URL?.trim();
  if (!direct) {
    throw new SeedGuardError('DIRECT_URL is not configured.');
  }
  if (refFromUrl(direct, 'DIRECT_URL') !== expected) {
    throw new SeedGuardError(
      'DIRECT_URL does not target the expected project reference.',
    );
  }

  const runtime = env.DATABASE_URL?.trim();
  if (!runtime) {
    throw new SeedGuardError('DATABASE_URL is not configured.');
  }
  if (refFromUrl(runtime, 'DATABASE_URL') !== expected) {
    throw new SeedGuardError(
      'DATABASE_URL does not target the expected project reference.',
    );
  }
  const runtimeUrl = new URL(runtime);
  if (
    !POOLER_HOST_PATTERN.test(runtimeUrl.hostname) ||
    runtimeUrl.port !== TRANSACTION_POOLER_PORT
  ) {
    throw new SeedGuardError(
      'DATABASE_URL must use the Supabase transaction pooler (port 6543).',
    );
  }

  const url = new URL(direct);
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new SeedGuardError(
      'DIRECT_URL must use the postgresql:// or postgres:// scheme.',
    );
  }
  if (!POOLER_HOST_PATTERN.test(url.hostname)) {
    throw new SeedGuardError('DIRECT_URL host is not a Supabase pooler host.');
  }
  if (url.port !== SESSION_POOLER_PORT) {
    throw new SeedGuardError(
      'DIRECT_URL must use the session pooler (port 5432).',
    );
  }

  return {
    connectionString: direct,
    host: url.hostname,
    port: url.port,
    maskedRef: `${expected.slice(0, 4)}...${expected.slice(-4)}`,
  };
}
