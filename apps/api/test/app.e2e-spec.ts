import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { DatabaseService } from './../src/database/database.service.js';

const APPROVED_ORIGIN = 'https://approved.example.com';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  const ping = vi.fn<() => Promise<void>>();

  beforeEach(async () => {
    vi.stubEnv('FRONTEND_URL', ` ${APPROVED_ORIGIN} , http://localhost:5173`);
    ping.mockResolvedValue();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DatabaseService)
      .useValue({ ping })
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    ping.mockReset();
    vi.unstubAllEnvs();
  });

  it('/ (GET) keeps the original unprefixed route', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('/api/v1/health (GET) does not depend on the database', async () => {
    ping.mockRejectedValue(new Error('down'));

    const response = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);

    expect(response.body).toMatchObject({ status: 'ok', service: 'api' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('/api/v1/health/db (GET) returns ok when the database responds', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health/db')
      .expect(200);

    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('/api/v1/health/db (GET) returns 503 without leaking details', async () => {
    ping.mockRejectedValue(new Error('password authentication failed'));

    const response = await request(app.getHttpServer())
      .get('/api/v1/health/db')
      .expect(503);

    expect(response.body).toEqual({ status: 'unavailable' });
    expect(response.text).not.toContain('password');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('allows an approved origin and withholds CORS headers from others', async () => {
    const approved = await request(app.getHttpServer())
      .options('/api/v1/health')
      .set('Origin', APPROVED_ORIGIN)
      .set('Access-Control-Request-Method', 'GET');
    expect(approved.headers['access-control-allow-origin']).toBe(
      APPROVED_ORIGIN,
    );
    expect(
      approved.headers['access-control-allow-credentials'],
    ).toBeUndefined();

    const rejected = await request(app.getHttpServer())
      .options('/api/v1/health')
      .set('Origin', 'https://evil.vercel.app')
      .set('Access-Control-Request-Method', 'GET');
    expect(rejected.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('Health database checks with the real DatabaseService (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it('boots and answers /health without any database configuration', async () => {
    vi.stubEnv('DATABASE_URL', '');

    await request(app.getHttpServer()).get('/api/v1/health').expect(200);
  });

  it('/api/v1/health/db returns 503 not_configured without DATABASE_URL', async () => {
    vi.stubEnv('DATABASE_URL', '');

    const response = await request(app.getHttpServer())
      .get('/api/v1/health/db')
      .expect(503);

    expect(response.body).toEqual({ status: 'not_configured' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('/api/v1/health/db stays disabled in Production even with a URL set', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('DATABASE_URL', 'postgresql://u:p@db.invalid:6543/postgres');

    const response = await request(app.getHttpServer())
      .get('/api/v1/health/db')
      .expect(503);

    expect(response.body).toEqual({ status: 'disabled' });
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
