import { describe, expect, it } from 'vitest';
import {
  parseProductionCommand,
  requireProductionTarget,
} from './production-provisioning.js';

const productionRef = 'productionprojectabc';
const developmentRef = 'developmentprojectab';
const pooler = 'aws-0-example.pooler.supabase.com';
const env = {
  NODE_ENV: 'production',
  PRODUCTION_PROJECT_REF: productionRef,
  DEVELOPMENT_PROJECT_REF: developmentRef,
  DIRECT_URL: `postgresql://postgres.${productionRef}:synthetic%3Fvalue@${pooler}:5432/postgres`,
  DATABASE_URL: `postgresql://gpmp_runtime.${productionRef}:synthetic@${pooler}:6543/postgres`,
};

describe('Production provisioning command', () => {
  it('defaults to dry-run and accepts only the explicit apply flag', () => {
    expect(parseProductionCommand(['catalog'])).toEqual({
      action: 'catalog',
      mode: 'dry-run',
    });
    expect(parseProductionCommand(['bootstrap-admin', '--apply'])).toEqual({
      action: 'bootstrap-admin',
      mode: 'apply',
    });
    for (const args of [
      [],
      ['--apply'],
      ['catalog', '--force'],
      ['catalog', '--apply', 'extra'],
    ]) {
      expect(() => parseProductionCommand(args)).toThrow('Usage:');
    }
  });

  it('accepts matching shared pooler URLs with the required modes and masks the reference', () => {
    const target = requireProductionTarget(env);
    expect(target.projectRef).toBe(productionRef);
    expect(target.maskedRef).toBe('prod...tabc');
    expect(target.session.host).toBe(`${pooler}:5432`);
  });

  it.each([
    { NODE_ENV: 'development' },
    { VERCEL: '1' },
    { VERCEL_ENV: 'production' },
    { PRODUCTION_PROJECT_REF: '' },
    { DEVELOPMENT_PROJECT_REF: '' },
    { DEVELOPMENT_PROJECT_REF: productionRef },
    { SEED_EXPECTED_PROJECT_REF: productionRef },
    { DIRECT_URL: env.DIRECT_URL.replace(productionRef, developmentRef) },
    { DATABASE_URL: env.DATABASE_URL.replace(productionRef, developmentRef) },
    { DIRECT_URL: env.DATABASE_URL },
    { DATABASE_URL: env.DIRECT_URL },
    { DIRECT_URL: env.DIRECT_URL.replace(pooler, '127.0.0.1') },
    {
      DATABASE_URL: env.DATABASE_URL.replace(
        pooler,
        'aws-2-other.pooler.supabase.com',
      ),
    },
    { DIRECT_URL: env.DIRECT_URL.replace(/\/postgres$/, '/unexpected') },
    { DIRECT_URL: env.DIRECT_URL.replace('postgresql:', 'https:') },
    { DIRECT_URL: `${env.DIRECT_URL}?host=127.0.0.1&sslmode=disable` },
    { DIRECT_URL: `${env.DIRECT_URL}#fragment` },
    { DIRECT_URL: env.DIRECT_URL.replace(':synthetic%3Fvalue', '') },
  ])('refuses invalid target configuration %j', (override) => {
    expect(() => requireProductionTarget({ ...env, ...override })).toThrow();
  });

  it('does not include credential contents in URL errors', () => {
    expect(() =>
      requireProductionTarget({
        ...env,
        DIRECT_URL: 'invalid-credential-data',
      }),
    ).toThrow(/^DIRECT_URL must be a Supabase shared pooler URL/);
  });
});
