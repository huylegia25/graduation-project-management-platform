import { randomUUID } from 'node:crypto';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { DatabaseService } from '../../src/database/database.service.js';
import { PrismaRefreshTokenStore } from '../../src/auth/refresh-token.store.js';
import {
  configureAuthEnvironment,
  createAuthDatabase,
  hashForSeed,
} from './auth-test-kit.js';
import type { TestDatabase } from './harness.js';

/** The fixtures date from 2023; the store runs on a fixed clock inside the suite's timeline. */
const CONTRACT_T0 = 1_700_000_000_000;

/**
 * Adapts the official contract fixtures to the schema without touching the
 * store under test: fixture user ids ("user-<uuid>") are mapped to real uuids,
 * and the user and family rows the fixtures take for granted are provisioned
 * first. Every store call itself goes unchanged to the real
 * PrismaRefreshTokenStore; with several stores, calls are spread over
 * independent connections so the concurrent cases really race.
 */
class ContractAdapter implements RefreshTokenStore {
  private readonly toReal = new Map<string, string>();
  private readonly toFixture = new Map<string, string>();
  private turn = 0;

  constructor(
    private readonly db: TestDatabase,
    private readonly stores: readonly RefreshTokenStore[],
  ) {}

  private pick(): RefreshTokenStore {
    return this.stores[this.turn++ % this.stores.length];
  }

  private real(fixtureUserId: string): string {
    let id = this.toReal.get(fixtureUserId);
    if (!id) {
      id = randomUUID();
      this.toReal.set(fixtureUserId, id);
      this.toFixture.set(id, fixtureUserId);
    }
    return id;
  }

  private async provision(record: RefreshTokenRecord): Promise<string> {
    const userId = this.real(record.userId);
    const hash = await hashForSeed('provisioned fixture user password');
    const client = await this.db.owner();
    try {
      await client.query(
        `INSERT INTO users (id, role, email, full_name, password_hash, updated_at)
         VALUES ($1, 'PLATFORM_ADMIN'::user_role, $2, 'Fixture User', $3, now())
         ON CONFLICT (id) DO NOTHING`,
        [userId, `${userId}@fixture.test`, hash],
      );
      await client.query(
        `INSERT INTO auth_session_families
           (id, user_id, session_id, session_version, created_at, expires_at)
         SELECT $1, u.id, $2, u.session_version,
                greatest($3::timestamptz, $4::timestamptz - interval '7 days'), $4::timestamptz
           FROM users u WHERE u.id = $5
         ON CONFLICT (id) DO NOTHING`,
        [
          record.familyId,
          `sid${randomUUID().replaceAll('-', '')}`,
          record.createdAt.toISOString(),
          record.familyExpiresAt.toISOString(),
          userId,
        ],
      );
    } finally {
      await client.end();
    }
    return userId;
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const record = await this.pick().getRefreshToken(id);
    return record
      ? {
          ...record,
          userId: this.toFixture.get(record.userId) ?? record.userId,
        }
      : undefined;
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    const userId = await this.provision(record);
    await this.pick().saveRefreshToken({ ...record, userId });
  }

  markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    return this.pick().markRefreshTokenUsed(id, at);
  }

  revokeRefreshTokenFamily(familyId: string): Promise<void> {
    return this.pick().revokeRefreshTokenFamily(familyId);
  }

  isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    return this.pick().isRefreshTokenFamilyRevoked(familyId);
  }

  revokeUserRefreshTokens(userId: string): Promise<void> {
    return this.pick().revokeUserRefreshTokens(this.real(userId));
  }
}

describe.each([
  { label: 'one store (one pooled connection)', instances: 1 },
  { label: 'four stores on independent connections', instances: 4 },
])(
  'official authentication store contract, real Prisma store: $label',
  ({ instances }) => {
    let db: TestDatabase;
    let restore: () => void;
    const services: DatabaseService[] = [];

    beforeAll(async () => {
      db = await createAuthDatabase();
      restore = configureAuthEnvironment(db).restore;
    });

    afterAll(async () => {
      await Promise.all(services.map((service) => service.onModuleDestroy()));
      restore();
      await db.drop();
    });

    const create = (): { refreshTokens: RefreshTokenStore } => {
      const stores = Array.from({ length: instances }, () => {
        const service = new DatabaseService();
        services.push(service);
        return new PrismaRefreshTokenStore(
          service,
          new AuthenticationStorage(),
          () => new Date(CONTRACT_T0),
        );
      });
      return { refreshTokens: new ContractAdapter(db, stores) };
    };

    const cases = authenticationStoreContract(create, {
      contracts: ['refreshTokens'],
      concurrent: true,
    });

    for (const contractCase of cases) {
      it(contractCase.name, async () => {
        await contractCase.run();
      });
    }
  },
);
