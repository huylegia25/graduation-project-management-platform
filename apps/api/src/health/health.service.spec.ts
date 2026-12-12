import { ServiceUnavailableException } from '@nestjs/common';
import {
  DatabaseConfigurationError,
  DatabaseNotConfiguredError,
} from '../database/database-ssl.js';
import type { DatabaseService } from '../database/database.service.js';
import { HealthService } from './health.service.js';

describe('HealthService', () => {
  const ping = vi.fn<() => Promise<void>>();
  const service = new HealthService({ ping } as unknown as DatabaseService);

  afterEach(() => {
    ping.mockReset();
    vi.unstubAllEnvs();
  });

  it('reports API health without touching the database', () => {
    const health = service.getHealth();

    expect(health.status).toBe('ok');
    expect(health.service).toBe('api');
    expect(ping).not.toHaveBeenCalled();
  });

  it('returns ok when the database responds', async () => {
    ping.mockResolvedValue();

    await expect(service.checkDatabase()).resolves.toEqual({ status: 'ok' });
  });

  it('maps a missing configuration to not_configured', async () => {
    ping.mockRejectedValue(new DatabaseNotConfiguredError());

    await expect(service.checkDatabase()).rejects.toMatchObject({
      response: { status: 'not_configured' },
    });
  });

  it('maps an invalid configuration to not_configured', async () => {
    ping.mockRejectedValue(
      new DatabaseConfigurationError('DATABASE_SSL_CA is invalid.'),
    );

    await expect(service.checkDatabase()).rejects.toMatchObject({
      response: { status: 'not_configured' },
    });
  });

  it('hides driver error details when the database fails', async () => {
    ping.mockRejectedValue(
      new Error('connect ECONNREFUSED db.secret-host.example:6543'),
    );

    const error = await service.checkDatabase().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getStatus()).toBe(503);
    expect(
      JSON.stringify((error as ServiceUnavailableException).getResponse()),
    ).toBe('{"status":"unavailable"}');
  });

  it('is disabled in the Vercel production environment', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');

    await expect(service.checkDatabase()).rejects.toMatchObject({
      response: { status: 'disabled' },
    });
    expect(ping).not.toHaveBeenCalled();
  });
});
