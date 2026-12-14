import { DatabaseNotConfiguredError } from './database-ssl.js';
import { SUPABASE_ROOT_CA_2021 } from './supabase-ca.js';
import { DatabaseService } from './database.service.js';

const mocks = vi.hoisted(() => ({
  adapters: [] as { config: Record<string, unknown>; options: unknown }[],
  clients: [] as {
    $queryRaw: ReturnType<typeof vi.fn>;
    $disconnect: ReturnType<typeof vi.fn>;
  }[],
}));

vi.mock('@prisma/adapter-pg', () => ({
  PrismaPg: class {
    constructor(config: Record<string, unknown>, options: unknown) {
      mocks.adapters.push({ config, options });
    }
  },
}));

vi.mock('../generated/prisma/client.js', () => ({
  PrismaClient: class {
    $queryRaw = vi.fn().mockResolvedValue([{ ok: 1 }]);
    $disconnect = vi.fn().mockResolvedValue(undefined);
    constructor() {
      mocks.clients.push(this);
    }
  },
}));

const URL_WITH_INSECURE_PARAMS =
  'postgresql://user:pw@aws-0-region.pooler.supabase.com:6543/postgres?sslmode=disable&ssl=false&sslaccept=accept_invalid_certs';

describe('DatabaseService', () => {
  let service: DatabaseService;

  beforeEach(() => {
    mocks.adapters.length = 0;
    mocks.clients.length = 0;
    vi.stubEnv('DATABASE_URL', URL_WITH_INSECURE_PARAMS);
    vi.stubEnv('DATABASE_SSL_CA', '');
    service = new DatabaseService();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not create a client or connect until it is used', () => {
    expect(mocks.clients).toHaveLength(0);
    expect(mocks.adapters).toHaveLength(0);
  });

  it('fails with a configuration error, and creates nothing, without DATABASE_URL', async () => {
    vi.stubEnv('DATABASE_URL', '');

    await expect(service.ping()).rejects.toBeInstanceOf(
      DatabaseNotConfiguredError,
    );
    expect(mocks.clients).toHaveLength(0);
    expect(mocks.adapters).toHaveLength(0);
  });

  it('reuses one client and adapter, including for concurrent first use', async () => {
    await Promise.all([service.ping(), service.ping(), service.ping()]);
    await service.ping();

    expect(mocks.clients).toHaveLength(1);
    expect(mocks.adapters).toHaveLength(1);
    expect(mocks.clients[0].$queryRaw).toHaveBeenCalledTimes(4);
    expect(service.getClient()).toBe(service.getClient());
  });

  it('keeps verified TLS, the single-connection pool, and the timeouts', () => {
    service.getClient();

    const { config } = mocks.adapters[0];
    expect(config).toMatchObject({
      connectionString:
        'postgresql://user:pw@aws-0-region.pooler.supabase.com:6543/postgres',
      ssl: { ca: SUPABASE_ROOT_CA_2021, rejectUnauthorized: true },
      max: 1,
      connectionTimeoutMillis: 3000,
      query_timeout: 3000,
      statement_timeout: 3000,
    });
  });

  it('accepts a bigint result and rejects an unexpected one', async () => {
    service.getClient();
    mocks.clients[0].$queryRaw.mockResolvedValueOnce([{ ok: 1n }]);
    await expect(service.ping()).resolves.toBeUndefined();

    mocks.clients[0].$queryRaw.mockResolvedValueOnce([{ ok: 2 }]);
    await expect(service.ping()).rejects.toThrow('Unexpected');
  });

  it('disconnects the client on destroy and can create a new one afterwards', async () => {
    await service.onModuleDestroy();
    expect(mocks.clients).toHaveLength(0);

    await service.ping();
    await service.onModuleDestroy();
    await service.onModuleDestroy();
    expect(mocks.clients[0].$disconnect).toHaveBeenCalledTimes(1);

    await service.ping();
    expect(mocks.clients).toHaveLength(2);
  });
});
