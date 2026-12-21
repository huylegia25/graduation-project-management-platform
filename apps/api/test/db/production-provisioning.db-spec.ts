import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { CONFIRMATION_PHRASE } from '../../src/database/bootstrap/bootstrap-platform-admin.js';
import {
  parseProductionCommand,
  runProductionProvisioning,
} from '../../src/database/production/production-provisioning.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { configureAuthEnvironment } from './auth-test-kit.js';
import {
  assertHarnessUrl,
  createTestDatabase,
  migrationDirectories,
  runPrisma,
  type TestDatabase,
} from './harness.js';

let db: TestDatabase;
let prisma: PrismaClient;
let app: INestApplication<App>;
let environment: ReturnType<typeof configureAuthEnvironment>;

beforeAll(async () => {
  db = await createTestDatabase();
  const deploy = runPrisma(db, ['migrate', 'deploy']);
  expect(deploy.status, deploy.output).toBe(0);
  const connectionString = assertHarnessUrl(db.ownerUrl, 'owner');
  prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString, max: 1 }),
  });
  await expect(
    prisma.$queryRaw`SELECT migration_name FROM public._prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`,
  ).resolves.toEqual(
    migrationDirectories().map((migration_name) => ({ migration_name })),
  );
  environment = configureAuthEnvironment(db);
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = module.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
}, 60_000);

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
  environment?.restore();
  await db?.drop();
});

it('provisions a fresh database and enforces the first-admin password change', async () => {
  const projectRef = 'productionprojectabc';
  const email = 'first.admin@gpmp.test';
  const name = 'Platform Operator';
  const password = randomBytes(24).toString('base64url');
  const newPassword = randomBytes(24).toString('base64url');
  const log = vi.fn<(line: string) => void>();
  const command = (
    args: string[],
    answers: string[] = [],
    secrets: string[] = [],
  ) => {
    const askSecret = vi.fn(() => Promise.resolve(secrets.shift() ?? ''));
    // Only the harness creates the loopback client. The CLI's target guard has no local exception.
    const result = runProductionProvisioning(
      parseProductionCommand(args),
      projectRef,
      prisma,
      {
        ask: () => Promise.resolve(answers.shift() ?? ''),
        askSecret,
        close: () => undefined,
      },
      log,
    );
    return { result, askSecret };
  };

  await command(['catalog']).result;
  expect(
    log.mock.calls.filter(([line]) => line.endsWith(': create')),
  ).toHaveLength(4);
  expect(await prisma.workflowComponentDefinition.count()).toBe(0);
  await expect(
    command(['catalog', '--apply'], ['wrong reference']).result,
  ).rejects.toThrow('authorization did not match');
  expect(await prisma.workflowComponentDefinition.count()).toBe(0);
  const catalogAuthorization = `APPLY PRODUCTION catalog ${projectRef}`;
  await command(['catalog', '--apply'], [catalogAuthorization]).result;
  const definitions = await prisma.workflowComponentDefinition.findMany({
    orderBy: { key: 'asc' },
  });
  expect(definitions).toHaveLength(4);
  expect(
    definitions.every(
      (definition) => definition.version === 1 && definition.isActive,
    ),
  ).toBe(true);
  await command(['catalog', '--apply'], [catalogAuthorization]).result;
  expect(
    await prisma.workflowComponentDefinition.findMany({
      orderBy: { key: 'asc' },
    }),
  ).toEqual(definitions);
  expect(log).toHaveBeenLastCalledWith('Rows written: 0');

  const preview = command(['bootstrap-admin'], [email, name]);
  await preview.result;
  expect(preview.askSecret).not.toHaveBeenCalled();
  const denied = command(
    ['bootstrap-admin', '--apply'],
    [catalogAuthorization],
  );
  await expect(denied.result).rejects.toThrow('authorization did not match');
  expect(denied.askSecret).not.toHaveBeenCalled();
  expect(await prisma.user.count()).toBe(0);
  const adminAnswers = [
    `APPLY PRODUCTION bootstrap-admin ${projectRef}`,
    email,
    name,
    CONFIRMATION_PHRASE,
  ];
  const args = ['bootstrap-admin', '--apply'];
  await command(args, [...adminAnswers], [password, password]).result;
  const duplicate = command(args, [...adminAnswers], [password, password]);
  await expect(duplicate.result).rejects.toMatchObject({
    code: 'ADMIN_EXISTS',
  });
  const users = await prisma.user.findMany();
  expect(users).toHaveLength(1);
  expect(users[0]).toMatchObject({
    role: 'PLATFORM_ADMIN',
    universityId: null,
    isActive: true,
    mustChangePassword: true,
  });
  expect(users[0].passwordHash).not.toBe(password);
  expect(log.mock.calls.flat().join('\n')).not.toContain(password);
  expect(log.mock.calls.flat().join('\n')).not.toContain(users[0].passwordHash);

  const server = app.getHttpServer();
  const login = (value: string) =>
    request(server).post('/api/v1/auth/login').send({ email, password: value });
  const initial = await login(password).expect(200);
  const header = `Bearer ${(initial.body as { accessToken: string }).accessToken}`;
  const blocked = await request(server)
    .get('/api/v1/platform/universities')
    .set('Authorization', header)
    .expect(403);
  expect(blocked.body).toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
  await request(server)
    .post('/api/v1/auth/change-password')
    .set('Authorization', header)
    .send({ currentPassword: password, newPassword })
    .expect(204);
  await request(server)
    .get('/api/v1/auth/me')
    .set('Authorization', header)
    .expect(401);
  await login(password).expect(401);
  const renewed = await login(newPassword).expect(200);
  await request(server)
    .get('/api/v1/platform/universities')
    .set(
      'Authorization',
      `Bearer ${(renewed.body as { accessToken: string }).accessToken}`,
    )
    .expect(200);
  expect(
    await prisma.user.findUnique({
      where: { id: users[0].id },
      select: { mustChangePassword: true },
    }),
  ).toEqual({ mustChangePassword: false });
}, 60_000);
