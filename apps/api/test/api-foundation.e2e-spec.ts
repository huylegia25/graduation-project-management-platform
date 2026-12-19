import { Body, Controller, Get, Module, Post, Query } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsString, Max, MinLength } from 'class-validator';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { DatabaseService } from './../src/database/database.service.js';
import { PublicRoute } from './../src/authorization/index.js';

// Test-only DTO and controller: S5 adds no business endpoints.
class SampleDto {
  @IsString()
  @MinLength(3)
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Max(10)
  count!: number;
}

class SampleQueryDto {
  @Transform(({ value }) => Number(value))
  @IsInt()
  page!: number;
}

@PublicRoute()
@Controller('test-validation')
class TestValidationController {
  @Post()
  create(@Body() dto: SampleDto) {
    return { name: dto.name, count: dto.count };
  }

  @Get('page')
  page(@Query() query: SampleQueryDto) {
    return { page: query.page, type: typeof query.page };
  }

  @Get('boom')
  boom(): never {
    throw Object.assign(new Error('relation "secret_table" does not exist'), {
      code: '42P01',
    });
  }
}

@Module({ controllers: [TestValidationController] })
class TestValidationModule {}

async function createApp(
  env: Record<string, string | undefined>,
): Promise<INestApplication<App>> {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) vi.stubEnv(key, undefined as unknown as string);
    else vi.stubEnv(key, value);
  }
  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [AppModule, TestValidationModule],
  })
    .overrideProvider(DatabaseService)
    .useValue({ ping: vi.fn().mockResolvedValue(undefined) })
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
  return app;
}

const NO_DEPLOYMENT = {
  VERCEL: undefined,
  VERCEL_ENV: undefined,
  SWAGGER_ENABLED: undefined,
};

describe('API foundation (e2e)', () => {
  let app: INestApplication<App>;

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  describe('validation and error format', () => {
    beforeEach(async () => {
      app = await createApp({ ...NO_DEPLOYMENT, NODE_ENV: 'test' });
    });

    it('accepts a valid body and converts explicitly declared types', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/test-validation')
        .send({ name: 'abc', count: '7' })
        .expect(201);
      expect(res.body).toEqual({ name: 'abc', count: 7 });
    });

    it('rejects missing, invalid, and unexpected properties without echoing values', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/test-validation')
        .send({
          name: 'x',
          count: 'not-a-number',
          role: 'PLATFORM_ADMIN',
          universityId: 'u-1',
        })
        .expect(400);
      expect(res.body).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Validation failed',
        path: '/api/v1/test-validation',
      });
      expect(res.body.details).toEqual(
        expect.arrayContaining([
          { field: 'name', rules: ['minLength'] },
          { field: 'count', rules: expect.arrayContaining(['isInt', 'max']) },
          { field: null, rules: ['unexpectedProperty'] },
        ]),
      );
      const text = res.text;
      for (const leaked of [
        'PLATFORM_ADMIN',
        'universityId',
        'role',
        'not-a-number',
        'u-1',
      ]) {
        expect(text).not.toContain(leaked);
      }
    });

    it('rejects an empty body with missing property rules', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/test-validation')
        .send({})
        .expect(400);
      expect(res.body.details.map((d: { field: string }) => d.field)).toEqual(
        expect.arrayContaining(['name', 'count']),
      );
    });

    it('rejects malformed JSON with the standard format', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/test-validation')
        .set('Content-Type', 'application/json')
        .send('{"name":')
        .expect(400);
      expect(res.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
      expect(res.text).not.toContain('Unexpected');
    });

    it('converts query values only through an explicit @Transform', async () => {
      const ok = await request(app.getHttpServer())
        .get('/api/v1/test-validation/page?page=3')
        .expect(200);
      expect(ok.body).toEqual({ page: 3, type: 'number' });
    });

    it('returns a sanitized 500 for unexpected errors', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/test-validation/boom')
        .expect(500);
      expect(res.body).toMatchObject({
        statusCode: 500,
        message: 'Internal server error.',
        path: '/api/v1/test-validation/boom',
      });
      expect(res.text).not.toMatch(/secret_table|42P01|relation|stack/);
    });

    it('uses the standard format for an unmatched route, without the query string', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/nope?token=abc')
        .expect(404);
      expect(res.body).toMatchObject({
        statusCode: 404,
        error: 'Not Found',
        path: '/api/v1/nope',
      });
      expect(res.text).not.toContain('token');
    });

    it('answers an unsupported method on an existing path with the actual Nest status', async () => {
      const res = await request(app.getHttpServer()).post('/api/v1/health');
      // Nest has no 405 handling: an unmatched method is a 404 in the standard format.
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({
        statusCode: 404,
        path: '/api/v1/health',
      });
    });
  });

  describe('health contracts are unchanged', () => {
    beforeEach(async () => {
      app = await createApp({ ...NO_DEPLOYMENT, NODE_ENV: 'test' });
    });

    it('keeps the exact health bodies and no-store', async () => {
      const ok = await request(app.getHttpServer())
        .get('/api/v1/health/db')
        .expect(200);
      expect(ok.body).toEqual({ status: 'ok' });
      expect(ok.headers['cache-control']).toBe('no-store');
      const live = await request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(200);
      expect(Object.keys(live.body).sort()).toEqual([
        'service',
        'status',
        'timestamp',
      ]);
      expect(live.headers['cache-control']).toBe('no-store');
    });
  });

  describe('Swagger environment gating', () => {
    it('serves the docs and OpenAPI JSON on Preview even with NODE_ENV=production', async () => {
      app = await createApp({
        VERCEL: '1',
        VERCEL_ENV: 'preview',
        NODE_ENV: 'production',
      });
      const json = await request(app.getHttpServer())
        .get('/api/v1/docs-json')
        .expect(200);
      const ui = await request(app.getHttpServer())
        .get('/api/v1/docs')
        .expect(200);
      expect(ui.text).toContain('swagger');

      const paths = json.body.paths as Record<string, unknown>;
      expect(Object.keys(paths)).toEqual(
        expect.arrayContaining(['/api/v1/health', '/api/v1/health/db']),
      );
      const schemas = json.body.components.schemas as Record<
        string,
        { properties: Record<string, unknown> }
      >;
      expect(Object.keys(schemas.ApiHealthResponse.properties)).toEqual([
        'status',
        'service',
        'timestamp',
      ]);
      expect(
        Object.keys(schemas.DatabaseUnavailableResponse.properties),
      ).toEqual(['status']);
      const dbOps = paths['/api/v1/health/db'] as {
        get: { responses: Record<string, unknown> };
      };
      expect(Object.keys(dbOps.get.responses)).toEqual(
        expect.arrayContaining(['200', '503']),
      );
      // Swagger UI assets are bundled, not loaded from a CDN.
      expect(ui.text).not.toMatch(/https?:\/\/(cdn|unpkg|cdnjs)/);
    });

    it('serves bundled UI assets', async () => {
      app = await createApp({ VERCEL_ENV: 'preview' });
      const assets = [
        ['swagger-ui.css', /text\/css/],
        ['swagger-ui-bundle.js', /javascript/],
        ['swagger-ui-standalone-preset.js', /javascript/],
      ] as const;
      for (const [file, type] of assets) {
        const res = await request(app.getHttpServer())
          .get(`/api/v1/docs/${file}`)
          .buffer(true)
          .expect(200);
        expect(res.headers['content-type']).toMatch(type);
        expect(Number(res.headers['content-length'])).toBeGreaterThan(1000);
      }
    });

    it.each([
      [
        'Production',
        { VERCEL: '1', VERCEL_ENV: 'production', NODE_ENV: 'development' },
      ],
      ['an unknown Vercel environment', { VERCEL: '1', VERCEL_ENV: 'staging' }],
      [
        'Vercel without VERCEL_ENV',
        { VERCEL: '1', VERCEL_ENV: undefined, NODE_ENV: 'development' },
      ],
      [
        'an unconfigured environment',
        { ...NO_DEPLOYMENT, NODE_ENV: undefined },
      ],
    ])('does not serve the docs on %s', async (_name, env) => {
      app = await createApp(env);
      await request(app.getHttpServer()).get('/api/v1/docs').expect(404);
      await request(app.getHttpServer()).get('/api/v1/docs-json').expect(404);
      await request(app.getHttpServer())
        .get('/api/v1/docs/swagger-ui-bundle.js')
        .expect(404);
      await request(app.getHttpServer())
        .get('/api/v1/docs/swagger-ui.css')
        .expect(404);
    });
  });
});
