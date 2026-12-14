import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isLocalHost,
  resolveCa,
  stripSslParams,
} from '../src/database/database-ssl.js';

/**
 * Builds the Prisma CLI connection URL with strict TLS verification.
 *
 * The Prisma schema engine does not use node-postgres, so the CA is passed as
 * a file through `sslcert` together with `sslaccept=strict` (certificate chain
 * and hostname verification). Existing SSL parameters in the URL are removed
 * first so they cannot weaken verification. Loopback hosts are left as is.
 * Returns undefined when no URL is configured, which keeps commands that do
 * not need a database (generate, validate) working without credentials.
 */
export function buildMigrationUrl(
  rawUrl: string | undefined = process.env.DIRECT_URL,
  caOverride: string | undefined = process.env.DATABASE_SSL_CA,
): string | undefined {
  const url = rawUrl?.trim();
  if (!url) {
    return undefined;
  }
  if (isLocalHost(url)) {
    return url;
  }

  const caPem = resolveCa(caOverride);
  // The CA is public; the file name is derived from its content.
  const hash = createHash('sha256').update(caPem).digest('hex').slice(0, 16);
  const caPath = join(tmpdir(), `gppp-db-ca-${hash}.pem`);
  if (!existsSync(caPath)) {
    writeFileSync(caPath, caPem, { encoding: 'utf8', mode: 0o600 });
  }

  const base = stripSslParams(url);
  const separator = base.includes('?') ? '&' : '?';
  const tls = `sslmode=require&sslaccept=strict&sslcert=${encodeURIComponent(caPath)}`;
  return `${base}${separator}${tls}`;
}
