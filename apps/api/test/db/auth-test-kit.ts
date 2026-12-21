import { randomBytes, randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import type pg from 'pg';
import {
  assertHarnessUrl,
  createTestDatabase,
  MIGRATION_1,
  MIGRATION_2,
  MIGRATION_3,
  MIGRATION_4,
  MIGRATION_5,
  MIGRATION_6,
  MIGRATION_7,
  MIGRATION_8,
  MIGRATION_9,
  MIGRATION_10,
  MIGRATION_11,
  replayMigrations,
  type TestDatabase,
} from './harness.js';

/**
 * Disposable database with all migrations replayed. Its default session
 * time zone is deliberately far from UTC (+14): auth SQL must not depend on it
 * (Supabase runs in UTC, developer machines often do not).
 */
export async function createAuthDatabase(): Promise<TestDatabase> {
  const db = await createTestDatabase();
  const admin = await db.admin();
  try {
    await admin.query(
      `ALTER DATABASE ${db.name} SET timezone = 'Pacific/Kiritimati'`,
    );
  } finally {
    await admin.end();
  }
  await replayMigrations(db, [
    MIGRATION_1,
    MIGRATION_2,
    MIGRATION_3,
    MIGRATION_4,
    MIGRATION_5,
    MIGRATION_6,
    MIGRATION_7,
    MIGRATION_8,
    MIGRATION_9,
    MIGRATION_10,
    MIGRATION_11,
  ]);
  return db;
}

/** Points the application at the harness database (guarded) and sets throwaway JWT settings. */
export function configureAuthEnvironment(db: TestDatabase): {
  secret: string;
  issuer: string;
  audience: string;
  restore: () => void;
} {
  const secret = randomBytes(48).toString('base64url');
  const issuer = 'https://auth.gpmp-test.invalid';
  const audience = 'gpmp-api-test';
  const previous = {
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_JWT_SECRET: process.env.AUTH_JWT_SECRET,
    AUTH_JWT_ISSUER: process.env.AUTH_JWT_ISSUER,
    AUTH_JWT_AUDIENCE: process.env.AUTH_JWT_AUDIENCE,
  };
  process.env.DATABASE_URL = assertHarnessUrl(db.ownerUrl, 'owner');
  process.env.AUTH_JWT_SECRET = secret;
  process.env.AUTH_JWT_ISSUER = issuer;
  process.env.AUTH_JWT_AUDIENCE = audience;
  return {
    secret,
    issuer,
    audience,
    restore: () => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    },
  };
}

/** Cheap scrypt parameters for seeded fixtures; verify() reads them from the hash. */
const seedHasher = new PasswordHasher({ logN: 10, r: 8, p: 1 });
export const hashForSeed = (password: string): Promise<string> =>
  seedHasher.hash(password);

export type SeedRole =
  'PLATFORM_ADMIN' | 'UNIVERSITY_ADMIN' | 'LECTURER' | 'STUDENT';

export async function seedUniversity(
  client: pg.Client,
  options: { code?: string; isActive?: boolean } = {},
): Promise<string> {
  const code = options.code ?? `u${randomBytes(4).toString('hex')}`;
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO universities (code, name, is_active, updated_at)
     VALUES ($1, $2, $3, now()) RETURNING id`,
    [code, `University ${code}`, options.isActive ?? true],
  );
  return rows[0].id;
}

export interface SeedUserOptions {
  role?: SeedRole;
  universityId?: string | null;
  email?: string;
  fullName?: string;
  password?: string;
  isActive?: boolean;
  mustChangePassword?: boolean;
}

export async function seedUser(
  client: pg.Client,
  options: SeedUserOptions = {},
): Promise<{ id: string; email: string; password: string }> {
  const role = options.role ?? 'STUDENT';
  const password = options.password ?? `correct horse ${randomUUID()}`;
  const email =
    options.email ?? `user-${randomBytes(4).toString('hex')}@gpmp.test`;
  let universityId = options.universityId;
  if (universityId === undefined) {
    universityId =
      role === 'PLATFORM_ADMIN' ? null : await seedUniversity(client);
  }
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO users (role, university_id, email, full_name, password_hash, is_active,
                        must_change_password, updated_at)
     VALUES ($1::user_role, $2, $3, $4, $5, $6, $7, now()) RETURNING id`,
    [
      role,
      universityId,
      email,
      options.fullName ?? 'Test Person',
      await hashForSeed(password),
      options.isActive ?? true,
      options.mustChangePassword ?? false,
    ],
  );
  return { id: rows[0].id, email, password };
}

/** A clock tests can move; the store and provider read it for every expiry decision. */
export class TestClock {
  constructor(private current = Date.now()) {}
  readonly now = (): Date => new Date(this.current);
  advance(ms: number): void {
    this.current += ms;
  }
  set(ms: number): void {
    this.current = ms;
  }
}
