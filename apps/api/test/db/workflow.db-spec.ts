import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { WORKFLOW_COMPONENT_DEFINITION_SEEDS } from '../../src/database/seed/workflow-component-definitions.data.js';
import {
  configureAuthEnvironment,
  createAuthDatabase,
  seedUniversity,
  seedUser,
  type SeedRole,
} from './auth-test-kit.js';
import type { TestDatabase } from './harness.js';

type TestApp = INestApplication<App>;

interface Actor {
  id: string;
  token: string;
}

const PROGRESS = {
  key: 'PROGRESS_REPORTING',
  enabled: true,
  settings: {
    frequency: 'BIWEEKLY',
    dueDayOfWeek: 5,
    allowLateSubmission: false,
  },
};
const TOPIC_OFF = { key: 'TOPIC_REGISTRATION', enabled: false };
const TOPIC_ON = {
  key: 'TOPIC_REGISTRATION',
  enabled: true,
  settings: {
    lecturerApprovalRequired: true,
    requireLecturerPreference: false,
  },
};

describe('Milestone 4 workflow configuration (disposable PostgreSQL)', () => {
  let db: TestDatabase;
  let sql: pg.Client;
  let env: ReturnType<typeof configureAuthEnvironment>;
  let app: TestApp;
  let uniA: string;
  let uniB: string;
  let adminA: Actor;
  let adminB: Actor;
  let lecturerA: Actor;
  let studentA: Actor;
  let termA: string;
  let termB: string;

  const http = () => request(app.getHttpServer());
  const call = (
    method: 'get' | 'post' | 'put',
    path: string,
    token: string | null,
    body?: object,
  ) => {
    let req = http()[method](`/api/v1${path}`);
    if (token) {
      req = req.set('Authorization', `Bearer ${token}`);
    }
    return body ? req.send(body) : req;
  };
  const actor = async (
    role: SeedRole,
    universityId: string,
    name: string,
  ): Promise<Actor> => {
    const seeded = await seedUser(sql, {
      role,
      universityId,
      email: `${name}@wf.test`,
    });
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: seeded.email, password: seeded.password });
    expect(res.status).toBe(200);
    return { id: seeded.id, token: res.body.accessToken as string };
  };
  const newTerm = async (
    universityId: string,
    code: string,
    status = 'ACTIVE',
  ) => {
    const { rows } = await sql.query<{ id: string }>(
      `INSERT INTO academic_terms (university_id, code, name, start_date, end_date, status, updated_at)
       VALUES ($1, $2, $2, '2026-09-01', '2027-01-15', $3::term_status, now()) RETURNING id`,
      [universityId, code, status],
    );
    return rows[0].id;
  };
  const draftPath = (term: string) => `/admin/terms/${term}/workflow/draft`;

  beforeAll(async () => {
    db = await createAuthDatabase();
    env = configureAuthEnvironment(db);
    sql = await db.owner();
    for (const seed of WORKFLOW_COMPONENT_DEFINITION_SEEDS) {
      await sql.query(
        `INSERT INTO workflow_component_definitions
           (key, version, display_name, description, settings_schema, is_active, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, now())`,
        [
          seed.key,
          seed.version,
          seed.displayName,
          seed.description,
          JSON.stringify(seed.settingsSchema),
          seed.isActive,
        ],
      );
    }
    uniA = await seedUniversity(sql, { code: 'wf-a' });
    uniB = await seedUniversity(sql, { code: 'wf-b' });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<TestApp>();
    configureApp(app);
    await app.init();
    adminA = await actor('UNIVERSITY_ADMIN', uniA, 'admin-a');
    adminB = await actor('UNIVERSITY_ADMIN', uniB, 'admin-b');
    lecturerA = await actor('LECTURER', uniA, 'lecturer-a');
    studentA = await actor('STUDENT', uniA, 'student-a');
    termA = await newTerm(uniA, 't-a');
    termB = await newTerm(uniB, 't-b');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await sql?.end();
    env?.restore();
    await db?.drop();
  });

  describe('catalog and authorization', () => {
    it('lists only active catalog definitions with their schemas', async () => {
      const res = await call('get', '/admin/workflow/catalog', adminA.token);
      expect(res.status).toBe(200);
      expect(res.body.map((c: { key: string }) => c.key)).toEqual([
        'FINAL_DOCUMENT_SUBMISSION',
        'PROGRESS_REPORTING',
        'PROJECT_COMPLETION',
        'TOPIC_REGISTRATION',
      ]);
      expect(res.body[0].settingsSchema.type).toBe('object');
    });

    it('rejects anonymous, lecturer and student callers', async () => {
      const paths = [
        '/admin/workflow/catalog',
        `/admin/terms/${termA}/workflow`,
      ];
      for (const path of paths) {
        expect((await call('get', path, null)).status).toBe(401);
        expect((await call('get', path, lecturerA.token)).status).toBe(403);
        expect((await call('get', path, studentA.token)).status).toBe(403);
      }
      const put = await call('put', draftPath(termA), studentA.token, {
        components: [],
      });
      expect(put.status).toBe(403);
    });
  });

  describe('draft, publish and versioning', () => {
    it('starts with no configuration', async () => {
      const res = await call(
        'get',
        `/admin/terms/${termA}/workflow`,
        adminA.token,
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        draft: null,
        published: null,
        history: [],
      });
      const preview = await call(
        'get',
        `/admin/terms/${termA}/workflow/snapshot-preview`,
        adminA.token,
      );
      expect(preview.status).toBe(404);
    });

    it('validates settings on the server', async () => {
      const bad = await call('put', draftPath(termA), adminA.token, {
        components: [
          {
            ...PROGRESS,
            settings: { ...PROGRESS.settings, frequency: 'MONTHLY' },
          },
          { key: 'UNKNOWN_COMPONENT', enabled: false },
          { key: 'TOPIC_REGISTRATION', enabled: true },
        ],
      });
      expect(bad.status).toBe(400);
      const rules = JSON.stringify(bad.body);
      expect(rules).toContain('unknownComponent');
      expect(rules).toContain('enum');
      expect(rules).toContain('required');
      const extra = await call('put', draftPath(termA), adminA.token, {
        components: [
          { ...TOPIC_ON, settings: { ...TOPIC_ON.settings, hack: true } },
        ],
      });
      expect(extra.status).toBe(400);
      const none = await call(
        'get',
        `/admin/terms/${termA}/workflow`,
        adminA.token,
      );
      expect(none.body.draft).toBeNull();
    });

    it('creates, replaces and publishes a draft; publishing twice is rejected', async () => {
      const created = await call('put', draftPath(termA), adminA.token, {
        components: [PROGRESS, TOPIC_OFF],
      });
      expect(created.status).toBe(200);
      expect(created.body).toMatchObject({
        version: 1,
        status: 'DRAFT',
        createdBy: adminA.id,
        publishedAt: null,
      });
      expect(created.body.components).toHaveLength(2);

      const replaced = await call('put', draftPath(termA), adminA.token, {
        components: [PROGRESS, TOPIC_ON],
      });
      expect(replaced.body.id).toBe(created.body.id);
      expect(
        replaced.body.components.find(
          (c: { key: string }) => c.key === 'TOPIC_REGISTRATION',
        ).enabled,
      ).toBe(true);

      const published = await call(
        'post',
        `${draftPath(termA)}/publish`,
        adminA.token,
      );
      expect(published.status).toBe(200);
      expect(published.body).toMatchObject({
        status: 'PUBLISHED',
        publishedBy: adminA.id,
      });
      expect(published.body.publishedAt).toBeTruthy();
      expect(
        (await call('post', `${draftPath(termA)}/publish`, adminA.token))
          .status,
      ).toBe(404);
    });

    it('applies only the published configuration and supersedes it on a newer publication', async () => {
      const second = await call('put', draftPath(termA), adminA.token, {
        components: [
          {
            ...PROGRESS,
            settings: { ...PROGRESS.settings, frequency: 'WEEKLY' },
          },
        ],
      });
      expect(second.body.version).toBe(2);

      // The unpublished draft does not change what new projects would receive.
      const before = await call(
        'get',
        `/admin/terms/${termA}/workflow/snapshot-preview`,
        adminA.token,
      );
      expect(before.body.configurationVersion).toBe(1);
      expect(
        before.body.components.find(
          (c: { key: string }) => c.key === 'PROGRESS_REPORTING',
        ).settings.frequency,
      ).toBe('BIWEEKLY');

      expect(
        (await call('post', `${draftPath(termA)}/publish`, adminA.token))
          .status,
      ).toBe(200);
      const view = await call(
        'get',
        `/admin/terms/${termA}/workflow`,
        adminA.token,
      );
      expect(view.body.published.version).toBe(2);
      expect(
        view.body.history.map((h: { version: number; status: string }) => [
          h.version,
          h.status,
        ]),
      ).toEqual([
        [2, 'PUBLISHED'],
        [1, 'SUPERSEDED'],
      ]);
      const { rows } = await sql.query(
        `SELECT c.settings FROM workflow_configuration_components c
           JOIN workflow_configurations w ON w.id = c.configuration_id
          WHERE w.academic_term_id = $1 AND w.version = 1 AND c.component_key = 'PROGRESS_REPORTING'`,
        [termA],
      );
      expect(rows[0].settings.frequency).toBe('BIWEEKLY');
    });

    it('does not allow configuring a closed term', async () => {
      const closed = await newTerm(uniA, 't-closed', 'CLOSED');
      const res = await call('put', draftPath(closed), adminA.token, {
        components: [TOPIC_OFF],
      });
      expect(res.status).toBe(409);
    });
  });

  describe('tenant isolation', () => {
    it("hides another university's term from every workflow operation", async () => {
      const attempts = [
        call('get', `/admin/terms/${termB}/workflow`, adminA.token),
        call('put', draftPath(termB), adminA.token, {
          components: [TOPIC_OFF],
        }),
        call('post', `${draftPath(termB)}/publish`, adminA.token),
        call(
          'get',
          `/admin/terms/${termB}/workflow/snapshot-preview`,
          adminA.token,
        ),
      ];
      for (const res of await Promise.all(attempts)) {
        expect(res.status).toBe(404);
      }
      const { rows } = await sql.query(
        `SELECT count(*)::int AS n FROM workflow_configurations WHERE academic_term_id = $1`,
        [termB],
      );
      expect(rows[0].n).toBe(0);
    });

    it('keeps each university workflow independent', async () => {
      const own = await call('put', draftPath(termB), adminB.token, {
        components: [TOPIC_OFF],
      });
      expect(own.status).toBe(200);
      const a = await call(
        'get',
        `/admin/terms/${termA}/workflow`,
        adminA.token,
      );
      expect(a.body.draft).toBeNull();
      expect(a.body.published.version).toBe(2);
    });
  });

  describe('database constraints', () => {
    const insertConfig = (
      university: string,
      term: string,
      createdBy: string,
      version: number,
    ) =>
      sql.query(
        `INSERT INTO workflow_configurations
           (university_id, academic_term_id, version, created_by, updated_at)
         VALUES ($1, $2, $3, $4, now())`,
        [university, term, version, createdBy],
      );

    it('allows only one draft per term', async () => {
      await expect(
        insertConfig(uniB, termB, adminB.id, 90),
      ).rejects.toMatchObject({
        code: '23505',
      });
    });

    it('rejects a university that differs from the term and creators from another university', async () => {
      const freshTerm = await newTerm(uniA, 't-fk');
      await expect(
        insertConfig(uniB, freshTerm, adminB.id, 1),
      ).rejects.toMatchObject({
        code: '23503',
      });
      await expect(
        insertConfig(uniA, freshTerm, adminB.id, 1),
      ).rejects.toMatchObject({
        code: '23000',
      });
    });

    it('rejects edits of a published configuration and its components', async () => {
      await expect(
        sql.query(
          `UPDATE workflow_configurations SET status = 'DRAFT', published_at = NULL, published_by = NULL
            WHERE academic_term_id = $1 AND status = 'PUBLISHED'`,
          [termA],
        ),
      ).rejects.toMatchObject({ code: '23000' });
      await expect(
        sql.query(
          `UPDATE workflow_configuration_components c SET is_enabled = false
             FROM workflow_configurations w
            WHERE w.id = c.configuration_id AND w.academic_term_id = $1 AND w.status = 'PUBLISHED'`,
          [termA],
        ),
      ).rejects.toMatchObject({ code: '23000' });
      await expect(
        sql.query(
          `DELETE FROM workflow_configurations WHERE academic_term_id = $1 AND status <> 'DRAFT'`,
          [termA],
        ),
      ).rejects.toMatchObject({ code: '23000' });
    });

    it('rejects enabled components without settings and inactive definitions', async () => {
      const draft = await sql.query<{ id: string }>(
        `SELECT id FROM workflow_configurations WHERE academic_term_id = $1`,
        [termB],
      );
      const id = draft.rows[0].id;
      await expect(
        sql.query(
          `INSERT INTO workflow_configuration_components
             (configuration_id, component_key, definition_version, is_enabled, updated_at)
           VALUES ($1, 'PROGRESS_REPORTING', 1, true, now())`,
          [id],
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await sql.query(
        `UPDATE workflow_component_definitions SET is_active = false WHERE key = 'PROJECT_COMPLETION'`,
      );
      try {
        await expect(
          sql.query(
            `INSERT INTO workflow_configuration_components
               (configuration_id, component_key, definition_version, is_enabled, updated_at)
             VALUES ($1, 'PROJECT_COMPLETION', 1, false, now())`,
            [id],
          ),
        ).rejects.toMatchObject({ code: '23000' });
        const api = await call('put', draftPath(termB), adminB.token, {
          components: [{ key: 'PROJECT_COMPLETION', enabled: false }],
        });
        expect(api.status).toBe(400);
      } finally {
        await sql.query(
          `UPDATE workflow_component_definitions SET is_active = true WHERE key = 'PROJECT_COMPLETION'`,
        );
      }
    });
  });
});
