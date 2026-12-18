import {
  DatabaseConfigurationError,
  resolveSsl,
  stripSslParams,
} from './database-ssl.js';
import { SUPABASE_ROOT_CA_2021 } from './supabase-ca.js';

const REMOTE =
  'postgresql://user:pw@aws-0-region.pooler.supabase.com:6543/postgres';

describe('resolveSsl', () => {
  it('verifies the server certificate against the Supabase CA by default', () => {
    expect(resolveSsl(REMOTE, undefined)).toEqual({
      ca: SUPABASE_ROOT_CA_2021,
      rejectUnauthorized: true,
    });
  });

  it('never disables verification for non-loopback or malformed hosts', () => {
    for (const url of [
      REMOTE,
      'not a url',
      'postgresql://user:pw@10.0.0.5/db',
    ]) {
      expect(resolveSsl(url, undefined)).toMatchObject({
        rejectUnauthorized: true,
      });
    }
  });

  it('skips TLS only for loopback hosts', () => {
    expect(resolveSsl('postgresql://u:p@localhost:5432/db', undefined)).toBe(
      false,
    );
    expect(resolveSsl('postgresql://u:p@127.0.0.1:5432/db', undefined)).toBe(
      false,
    );
  });

  it('accepts a PEM override, including escaped newlines', () => {
    const pem =
      '-----BEGIN CERTIFICATE-----\\nAAAA\\n-----END CERTIFICATE-----';

    expect(resolveSsl(REMOTE, pem)).toEqual({
      ca: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----',
      rejectUnauthorized: true,
    });
  });

  it('fails instead of falling back when the override is not a certificate', () => {
    expect(() => resolveSsl(REMOTE, 'garbage')).toThrow(
      DatabaseConfigurationError,
    );
  });
});

describe('stripSslParams', () => {
  it('removes every SSL-related parameter, including Prisma and pg ones', () => {
    expect(
      stripSslParams(
        'postgresql://u:p@h/db?ssl=0&sslaccept=accept_invalid_certs&sslidentity=a&sslpassword=b&sslmode=disable&x=1',
      ),
    ).toBe('postgresql://u:p@h/db?x=1');
  });

  it('removes SSL parameters and keeps the rest of the string intact', () => {
    expect(
      stripSslParams(
        'postgresql://u:p%40w@h:6543/db?sslmode=disable&pgbouncer=true&SSLROOTCERT=x',
      ),
    ).toBe('postgresql://u:p%40w@h:6543/db?pgbouncer=true');
    expect(stripSslParams('postgresql://u:p@h/db?sslmode=require')).toBe(
      'postgresql://u:p@h/db',
    );
    expect(stripSslParams('postgresql://u:p@h/db')).toBe(
      'postgresql://u:p@h/db',
    );
  });
});
