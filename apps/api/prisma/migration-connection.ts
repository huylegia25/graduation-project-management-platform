import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DatabaseConfigurationError,
  isLocalHost,
  resolveCa,
  stripSslParams,
} from '../src/database/database-ssl.js';

interface CaFile {
  dir: string;
  path: string;
}

const caFiles = new Map<string, CaFile>();
let cleanupRegistered = false;

/** Removes every CA file created by this process. */
export function disposeCaFiles(): void {
  for (const { dir } of caFiles.values()) {
    rmSync(dir, { recursive: true, force: true });
  }
  caFiles.clear();
}

/**
 * Writes the CA to a file only this process created and returns its path.
 *
 * Each file lives in its own freshly created temporary directory, so there is
 * no predictable path that another process or user could pre-create, swap, or
 * race against. The content is read back and compared before use, and the
 * directory is removed when the process exits.
 */
function writeCaFile(caPem: string): string {
  const key = createHash('sha256').update(caPem).digest('hex');
  const cached = caFiles.get(key);
  if (cached && existsSync(cached.path)) {
    if (readFileSync(cached.path, 'utf8') === caPem) {
      return cached.path;
    }
    rmSync(cached.dir, { recursive: true, force: true });
    caFiles.delete(key);
  }

  const dir = mkdtempSync(join(tmpdir(), 'gppp-db-ca-'));
  const path = join(dir, 'ca.pem');
  try {
    writeFileSync(path, caPem, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    if (readFileSync(path, 'utf8') !== caPem) {
      throw new DatabaseConfigurationError(
        'The temporary CA file does not match the configured CA.',
      );
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }

  caFiles.set(key, { dir, path });
  if (!cleanupRegistered) {
    cleanupRegistered = true;
    process.once('exit', disposeCaFiles);
  }
  return path;
}

/**
 * Builds the Prisma CLI connection URL with strict TLS verification.
 *
 * The Prisma schema engine does not use node-postgres, so the CA is passed as
 * a file through `sslcert` together with `sslaccept=strict` (certificate chain
 * and hostname verification). Existing SSL parameters in the URL are removed
 * first so they cannot weaken verification. Loopback hosts are left as is.
 * Returns undefined when no URL is configured, which keeps commands that do
 * not need a database (generate, validate) working without credentials.
 * Error messages never contain the URL.
 */
export function buildMigrationUrl(
  rawUrl: string | undefined = process.env.DIRECT_URL,
  caOverride: string | undefined = process.env.DATABASE_SSL_CA,
): string | undefined {
  const url = rawUrl?.trim();
  if (!url) {
    return undefined;
  }

  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    throw new DatabaseConfigurationError(
      'DIRECT_URL is not a valid connection URL (percent-encode special characters in the password).',
    );
  }
  if (protocol !== 'postgresql:' && protocol !== 'postgres:') {
    throw new DatabaseConfigurationError(
      'DIRECT_URL must use the postgresql:// or postgres:// scheme.',
    );
  }

  if (isLocalHost(url)) {
    return url;
  }

  const caPath = writeCaFile(resolveCa(caOverride));
  const base = stripSslParams(url);
  const separator = base.includes('?') ? '&' : '?';
  const tls = `sslmode=require&sslaccept=strict&sslcert=${encodeURIComponent(caPath)}`;
  return `${base}${separator}${tls}`;
}
