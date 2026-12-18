import { describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import {
  adminUrl,
  assertHarnessUrl,
  createTestDatabase,
  IsolationError,
  ownerUrl,
  serverVersion,
} from './harness.js';

describe('database test isolation', () => {
  it('runs on the harness-owned PostgreSQL 17 cluster', async () => {
    expect(await serverVersion()).toMatch(/^17\./);
    const cluster = inject('pgCluster');
    expect(cluster.host).toBe('127.0.0.1');
    expect(cluster.port).toBeGreaterThan(1024);
    expect([5432, 6543]).not.toContain(cluster.port);
  });

  it('starts every file without inherited connection settings', () => {
    for (const name of [
      'DATABASE_URL',
      'DIRECT_URL',
      'SEED_EXPECTED_PROJECT_REF',
    ]) {
      expect(process.env[name]).toBeUndefined();
    }
  });

  it('accepts only databases created by the harness', async () => {
    const db = await createTestDatabase();
    try {
      expect(assertHarnessUrl(db.ownerUrl, 'owner')).toBe(db.ownerUrl);
      expect(assertHarnessUrl(adminUrl(), 'admin')).toBeTruthy();
    } finally {
      await db.drop();
    }
  });

  it('rejects every other target before connecting', async () => {
    const db = await createTestDatabase();
    try {
      const c = inject('pgCluster');
      const good = ownerUrl(db.name);
      const bad = [
        // Supabase-like hosts and ports
        `postgresql://owner:pw@aws-0-region.pooler.supabase.com:5432/${db.name}`,
        `postgresql://owner:pw@aws-0-region.pooler.supabase.com:6543/postgres`,
        // Loopback alone is not enough: wrong port, host spelling, user, database
        `postgresql://gpmp_test_owner:x@127.0.0.1:5432/${db.name}`,
        `postgresql://gpmp_test_owner:x@localhost:${c.port}/${db.name}`,
        `postgresql://gpmp_test_owner:x@[::1]:${c.port}/${db.name}`,
        `postgresql://postgres:x@127.0.0.1:${c.port}/${db.name}`,
        `postgresql://gpmp_test_owner:x@127.0.0.1:${c.port}/postgres`,
        `postgresql://gpmp_test_owner:x@127.0.0.1:${c.port}/gpmp_test_0000000000000000`,
        `postgresql://gpmp_test_owner:x@127.0.0.1:${c.port}/template1`,
        // Extra connection parameters and wrong scheme / garbage
        `${good}?sslmode=disable`,
        good.replace('postgresql:', 'mysql:'),
        'not a url',
      ];
      for (const url of bad) {
        expect(() => assertHarnessUrl(url, 'owner')).toThrow(IsolationError);
      }
      // The admin user may not be used as the owner and vice versa.
      expect(() => assertHarnessUrl(adminUrl(db.name), 'owner')).toThrow(
        IsolationError,
      );
      expect(() => assertHarnessUrl(good, 'admin')).toThrow(IsolationError);
    } finally {
      await db.drop();
    }
  });
});
