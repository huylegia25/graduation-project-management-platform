import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseConfigurationError } from '../src/database/database-ssl.js';
import { SUPABASE_ROOT_CA_2021 } from '../src/database/supabase-ca.js';
import { buildMigrationUrl, disposeCaFiles } from './migration-connection.js';

const REMOTE =
  'postgresql://user:pw@aws-0-region.pooler.supabase.com:5432/postgres';

function caPathFrom(url: string): string {
  const value = new URL(url).searchParams.get('sslcert');
  if (!value) {
    throw new Error('sslcert is missing');
  }
  return value;
}

describe('buildMigrationUrl', () => {
  afterEach(() => {
    disposeCaFiles();
    vi.unstubAllEnvs();
  });

  it('returns undefined when no URL is configured', () => {
    expect(buildMigrationUrl(undefined, undefined)).toBeUndefined();
    expect(buildMigrationUrl('   ', undefined)).toBeUndefined();
  });

  it('rejects invalid URLs and schemes without echoing the value', () => {
    for (const bad of ['not a url', 'mysql://u:secret-pw@host/db']) {
      const error = (() => {
        try {
          buildMigrationUrl(bad, undefined);
        } catch (e) {
          return e as Error;
        }
      })();

      expect(error).toBeInstanceOf(DatabaseConfigurationError);
      expect(error?.message).not.toContain('secret-pw');
      expect(error?.message).not.toContain(bad);
    }
  });

  it('enforces strict TLS with the Supabase CA for remote hosts', () => {
    const url = buildMigrationUrl(REMOTE, undefined) as string;
    const params = new URL(url).searchParams;

    expect(params.get('sslmode')).toBe('require');
    expect(params.get('sslaccept')).toBe('strict');
    expect(readFileSync(caPathFrom(url), 'utf8')).toBe(SUPABASE_ROOT_CA_2021);
  });

  it('removes insecure SSL parameters and keeps unrelated ones', () => {
    const url = buildMigrationUrl(
      `${REMOTE}?sslmode=disable&SSLACCEPT=accept_invalid_certs&ssl=false&sslrootcert=x&sslidentity=y&application_name=api`,
      undefined,
    ) as string;
    const params = new URL(url).searchParams;

    expect(params.getAll('sslmode')).toEqual(['require']);
    expect(params.getAll('sslaccept')).toEqual(['strict']);
    expect(params.has('SSLACCEPT')).toBe(false);
    expect(params.has('ssl')).toBe(false);
    expect(params.has('sslrootcert')).toBe(false);
    expect(params.has('sslidentity')).toBe(false);
    expect(params.get('application_name')).toBe('api');
  });

  it('leaves loopback hosts untouched and writes no CA file', () => {
    const local = 'postgresql://u:p@localhost:5432/db?sslmode=disable';

    expect(buildMigrationUrl(local, undefined)).toBe(local);
  });

  it('uses a custom CA, including escaped newlines, and rejects a non-certificate', () => {
    const pem =
      '-----BEGIN CERTIFICATE-----\\nAAAA\\n-----END CERTIFICATE-----';
    const url = buildMigrationUrl(REMOTE, pem) as string;

    expect(readFileSync(caPathFrom(url), 'utf8')).toBe(
      '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----',
    );
    expect(() => buildMigrationUrl(REMOTE, 'garbage')).toThrow(
      DatabaseConfigurationError,
    );
  });

  it('percent-encodes CA paths that contain spaces and separators', () => {
    const base = mkdtempSync(join(tmpdir(), 'gppp test dir '));
    vi.stubEnv('TMPDIR', base);
    vi.stubEnv('TMP', base);
    vi.stubEnv('TEMP', base);
    try {
      const url = buildMigrationUrl(REMOTE, undefined) as string;
      const raw = url.slice(url.indexOf('sslcert=') + 'sslcert='.length);

      expect(raw).not.toMatch(/[ \\]/);
      expect(raw).toContain('%20');
      expect(existsSync(caPathFrom(url))).toBe(true);
    } finally {
      disposeCaFiles();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('reuses a verified file but never trusts one whose content changed', () => {
    const first = caPathFrom(buildMigrationUrl(REMOTE, undefined) as string);
    const again = caPathFrom(buildMigrationUrl(REMOTE, undefined) as string);
    expect(again).toBe(first);

    writeFileSync(first, 'tampered');
    const third = caPathFrom(buildMigrationUrl(REMOTE, undefined) as string);

    expect(readFileSync(third, 'utf8')).toBe(SUPABASE_ROOT_CA_2021);
  });

  it('creates a private file per process and removes it on dispose', () => {
    const path = caPathFrom(buildMigrationUrl(REMOTE, undefined) as string);
    expect(path.startsWith(tmpdir())).toBe(true);
    expect(existsSync(path)).toBe(true);

    disposeCaFiles();

    expect(existsSync(path)).toBe(false);
  });
});
