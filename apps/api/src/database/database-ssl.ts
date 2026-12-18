import type { ConnectionOptions } from 'node:tls';
import { SUPABASE_ROOT_CA_2021 } from './supabase-ca.js';

/** Raised for unusable database configuration; messages never contain values. */
export class DatabaseConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseConfigurationError';
  }
}

export class DatabaseNotConfiguredError extends DatabaseConfigurationError {
  constructor() {
    super('DATABASE_URL is not configured.');
    this.name = 'DatabaseNotConfiguredError';
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

// pg-connection-string replaces the whole `ssl` option when any of these are
// present, which could silently weaken verification. The Prisma-specific
// parameters (sslaccept, sslidentity, sslpassword) are removed as well because
// the Prisma CLI URL is built from the same sanitised string.
const SSL_QUERY_PARAMS = new Set([
  'ssl',
  'sslmode',
  'sslcert',
  'sslkey',
  'sslrootcert',
  'sslnegotiation',
  'sslaccept',
  'sslidentity',
  'sslpassword',
  'uselibpqcompat',
]);

/** Removes SSL-related query parameters so the explicit `ssl` option always wins. */
export function stripSslParams(connectionString: string): string {
  const queryStart = connectionString.indexOf('?');
  if (queryStart === -1) {
    return connectionString;
  }

  const kept = connectionString
    .slice(queryStart + 1)
    .split('&')
    .filter((pair) => pair !== '')
    .filter((pair) => !SSL_QUERY_PARAMS.has(pair.split('=')[0].toLowerCase()));

  const base = connectionString.slice(0, queryStart);
  return kept.length > 0 ? `${base}?${kept.join('&')}` : base;
}

export function isLocalHost(connectionString: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(connectionString).hostname.toLowerCase());
  } catch {
    // Unparseable strings are treated as remote, so they get verified TLS.
    return false;
  }
}

export function resolveCa(override: string | undefined): string {
  const value = override?.trim();
  if (!value) {
    return SUPABASE_ROOT_CA_2021;
  }

  // Environment variables often carry PEM newlines as the two characters "\n".
  const pem = value.replace(/\\n/g, '\n');
  if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
    throw new DatabaseConfigurationError(
      'DATABASE_SSL_CA does not contain a PEM certificate.',
    );
  }
  return pem;
}

/**
 * Returns the TLS options for a database connection.
 *
 * Non-loopback hosts always use TLS with full certificate and hostname
 * verification against the Supabase CA (or DATABASE_SSL_CA). There is no
 * fallback to unverified or unencrypted connections. Loopback hosts, for
 * example a local PostgreSQL, are the only exception.
 */
export function resolveSsl(
  connectionString: string,
  caOverride: string | undefined = process.env.DATABASE_SSL_CA,
): ConnectionOptions | false {
  if (isLocalHost(connectionString)) {
    return false;
  }
  return { ca: resolveCa(caOverride), rejectUnauthorized: true };
}
