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

const topic = (
  lecturerApprovalRequired: boolean,
  requireLecturerPreference = false,
) => ({
  key: 'TOPIC_REGISTRATION',
  enabled: true,
  settings: { lecturerApprovalRequired, requireLecturerPreference },
});
const progress = (frequency: 'WEEKLY' | 'BIWEEKLY') => ({
  key: 'PROGRESS_REPORTING',
  enabled: true,
  settings: { frequency, dueDayOfWeek: 5, allowLateSubmission: false },
});
const TOPIC_OFF = { key: 'TOPIC_REGISTRATION', enabled: false };

describe('Milestone 5 registrations, projects and snapshots (disposable PostgreSQL)', () => {
  let db: TestDatabase;
  let sql: pg.Client;
  let env: ReturnType<typeof configureAuthEnvironment>;
  let app: TestApp;
  let uniA: string;
  let uniB: string;
  let adminA: Actor;
  let adminB: Actor;
  let lecturerA: Actor;
  let lecturerA2: Actor;
  let studentB: Actor;
  let counter = 0;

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
      email: `${name}@pj.test`,
    });
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: seeded.email, password: seeded.password });
    expect(res.status).toBe(200);
    return { id: seeded.id, token: res.body.accessToken as string };
  };
  const student = (universityId = uniA) =>
    actor('STUDENT', universityId, `student-${++counter}`);
  const newTerm = async (universityId: string, status = 'ACTIVE') => {
    const code = `t-${++counter}`;
    const { rows } = await sql.query<{ id: string }>(
      `INSERT INTO academic_terms (university_id, code, name, start_date, end_date, status, updated_at)
       VALUES ($1, $2, $2, '2026-09-01', '2027-01-15', $3::term_status, now()) RETURNING id`,
      [universityId, code, status],
    );
    return rows[0].id;
  };
  const publish = async (
    token: string,
    term: string,
    components: object[],
  ): Promise<{ id: string; version: number }> => {
    const draft = `/admin/terms/${term}/workflow/draft`;
    expect((await call('put', draft, token, { components })).status).toBe(200);
    const res = await call('post', `${draft}/publish`, token);
    expect(res.status).toBe(200);
    return res.body as { id: string; version: number };
  };
  const register = (
    token: string,
    termId: string,
    extra: object = {},
    title = 'Topic title',
  ) =>
    call('post', '/registrations', token, {
      termId,
      title,
      description: 'Short description',
      ...extra,
    });
  const review = (token: string, id: string, body: object) =>
    call('post', `/registrations/${id}/review`, token, body);
  const count = async (table: string): Promise<number> =>
    Number(
      (await sql.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`))
        .rows[0].n,
    );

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
    uniA = await seedUniversity(sql, { code: 'pj-a' });
    uniB = await seedUniversity(sql, { code: 'pj-b' });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<TestApp>();
    configureApp(app);
    await app.init();
    adminA = await actor('UNIVERSITY_ADMIN', uniA, 'admin-a');
    adminB = await actor('UNIVERSITY_ADMIN', uniB, 'admin-b');
    lecturerA = await actor('LECTURER', uniA, 'lecturer-a');
    lecturerA2 = await actor('LECTURER', uniA, 'lecturer-a2');
    studentB = await student(uniB);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await sql?.end();
    env?.restore();
    await db?.drop();
  });

  describe('missing published configuration', () => {
    it('blocks registration and direct creation until a configuration is published', async () => {
      const term = await newTerm(uniA);
      const s = await student();
      const reg = await register(s.token, term);
      expect(reg.status).toBe(409);
      expect(reg.body.code).toBe('WORKFLOW_NOT_PUBLISHED');

      const direct = await call('post', '/projects', adminA.token, {
        termId: term,
        title: 'P',
        studentIds: [s.id],
        supervisorIds: [lecturerA.id],
      });
      expect(direct.status).toBe(409);
      expect(direct.body.code).toBe('WORKFLOW_NOT_PUBLISHED');
      expect(await count('projects')).toBe(0);
    });

    it('does not treat a draft as published', async () => {
      const term = await newTerm(uniA);
      await call('put', `/admin/terms/${term}/workflow/draft`, adminA.token, {
        components: [topic(true)],
      });
      const s = await student();
      expect((await register(s.token, term)).body.code).toBe(
        'WORKFLOW_NOT_PUBLISHED',
      );
    });
  });

  describe('version pinning and snapshot immutability (v1 -> register -> v2 -> approve)', () => {
    it('creates the project from the pinned v1 snapshot after v2 is published', async () => {
      const term = await newTerm(uniA);
      const v1 = await publish(adminA.token, term, [
        topic(true),
        progress('BIWEEKLY'),
      ]);
      const s = await student();
      const reg = await register(s.token, term, {
        preferredLecturerId: lecturerA.id,
      });
      expect(reg.status).toBe(201);
      expect(reg.body).toMatchObject({
        status: 'PENDING',
        workflowVersion: v1.version,
      });

      const v2 = await publish(adminA.token, term, [
        topic(true),
        progress('WEEKLY'),
      ]);
      expect(v2.version).toBe(v1.version + 1);

      // The pending registration still points to v1 (now SUPERSEDED).
      const pending = await call(
        'get',
        `/registrations/${reg.body.id}`,
        s.token,
      );
      expect(pending.body).toMatchObject({
        workflowVersion: v1.version,
        workflowStatus: 'SUPERSEDED',
      });

      const approved = await review(lecturerA.token, reg.body.id, {
        decision: 'APPROVE',
      });
      expect(approved.status).toBe(200);
      expect(approved.body.status).toBe('APPROVED');
      const projectId = approved.body.projectId as string;

      const project = await call('get', `/projects/${projectId}`, s.token);
      expect(project.status).toBe(200);
      expect(project.body.source).toBe('ONLINE_REGISTRATION');
      expect(project.body.supervisors[0].id).toBe(lecturerA.id);
      expect(project.body.workflowSnapshot.configurationVersion).toBe(
        v1.version,
      );
      expect(project.body.workflowSnapshot.sourceConfigurationId).toBe(v1.id);
      const progressSnap = project.body.workflowSnapshot.components.find(
        (c: { key: string }) => c.key === 'PROGRESS_REPORTING',
      );
      expect(progressSnap.settings.frequency).toBe('BIWEEKLY');

      // Publishing v3 does not alter the existing snapshot.
      await publish(adminA.token, term, [TOPIC_OFF, progress('WEEKLY')]);
      const again = await call('get', `/projects/${projectId}`, adminA.token);
      expect(again.body.workflowSnapshot).toEqual(
        project.body.workflowSnapshot,
      );

      // Snapshot rows are append-only at the database level.
      await expect(
        sql.query(
          `UPDATE project_workflow_snapshots SET configuration_version = 99 WHERE project_id = $1`,
          [projectId],
        ),
      ).rejects.toThrow(/immutable/);
      await expect(
        sql.query(
          `DELETE FROM project_workflow_component_snapshots WHERE snapshot_id IN
             (SELECT id FROM project_workflow_snapshots WHERE project_id = $1)`,
          [projectId],
        ),
      ).rejects.toThrow(/immutable/);
    });
  });

  describe('review rules', () => {
    it('lets only the preferred lecturer or an admin review, tenant-scoped', async () => {
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [topic(true)]);
      const s = await student();
      const reg = await register(s.token, term, {
        preferredLecturerId: lecturerA.id,
      });
      const id = reg.body.id as string;

      expect((await review(s.token, id, { decision: 'APPROVE' })).status).toBe(
        403,
      );
      expect(
        (await review(lecturerA2.token, id, { decision: 'APPROVE' })).status,
      ).toBe(404);
      expect(
        (await review(adminB.token, id, { decision: 'APPROVE' })).status,
      ).toBe(404);
      expect(
        (await call('get', `/registrations/${id}`, adminB.token)).status,
      ).toBe(404);
      expect(
        (await call('get', `/registrations/${id}`, studentB.token)).status,
      ).toBe(404);
      expect(
        (await call('get', `/registrations/${id}`, lecturerA2.token)).status,
      ).toBe(404);
    });

    it('requires a comment to reject or request revision', async () => {
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [topic(true)]);
      const s = await student();
      const reg = await register(s.token, term, {
        preferredLecturerId: lecturerA.id,
      });
      const res = await review(lecturerA.token, reg.body.id, {
        decision: 'REJECT',
      });
      expect(res.status).toBe(400);
    });

    it('keeps history through revision and resubmission, and rejection is terminal', async () => {
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [topic(true)]);
      const s = await student();
      const reg = await register(s.token, term, {
        preferredLecturerId: lecturerA.id,
      });
      const id = reg.body.id as string;

      const revision = await review(lecturerA.token, id, {
        decision: 'REQUEST_REVISION',
        comment: 'Narrow the scope',
      });
      expect(revision.body.status).toBe('REVISION_REQUESTED');
      expect(
        (await review(lecturerA.token, id, { decision: 'APPROVE' })).body.code,
      ).toBe('REGISTRATION_NOT_REVIEWABLE');
      // A request awaiting revision still counts as open.
      expect((await register(s.token, term)).body.code).toBe(
        'OPEN_REGISTRATION_EXISTS',
      );
      // Another student cannot resubmit it.
      const other = await student();
      expect(
        (
          await call('post', `/registrations/${id}/resubmit`, other.token, {
            title: 'x',
            description: 'y',
          })
        ).status,
      ).toBe(404);

      const resubmitted = await call(
        'post',
        `/registrations/${id}/resubmit`,
        s.token,
        { title: 'Narrower topic', description: 'New text' },
      );
      expect(resubmitted.status).toBe(200);
      expect(resubmitted.body.status).toBe('PENDING');
      expect(resubmitted.body.title).toBe('Narrower topic');

      const rejected = await review(lecturerA.token, id, {
        decision: 'REJECT',
        comment: 'Not suitable',
      });
      expect(rejected.body.status).toBe('REJECTED');
      expect(rejected.body.events.map((e: { type: string }) => e.type)).toEqual(
        ['SUBMITTED', 'REVISION_REQUESTED', 'RESUBMITTED', 'REJECTED'],
      );
      expect(
        (
          await call('post', `/registrations/${id}/resubmit`, s.token, {
            title: 'x',
            description: 'y',
          })
        ).body.code,
      ).toBe('REGISTRATION_NOT_REVIEWABLE');
      await expect(
        sql.query(`UPDATE registration_request_events SET comment = 'x'`),
      ).rejects.toThrow(/immutable/);

      // After a rejection the student may submit a new request.
      expect((await register(s.token, term, {}, 'Second idea')).status).toBe(
        201,
      );
    });

    it('uses admin review when lecturer approval is not required', async () => {
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [topic(false)]);
      const s = await student();
      const reg = await register(s.token, term, {
        preferredLecturerId: lecturerA.id,
      });
      const id = reg.body.id as string;
      expect(reg.body.canReview).toBe(false);
      expect(
        (await review(lecturerA.token, id, { decision: 'APPROVE' })).status,
      ).toBe(403);

      const noSupervisor = await register((await student()).token, term);
      expect(
        (
          await review(adminA.token, noSupervisor.body.id, {
            decision: 'APPROVE',
          })
        ).status,
      ).toBe(400);

      const ok = await review(adminA.token, noSupervisor.body.id, {
        decision: 'APPROVE',
        supervisorId: lecturerA2.id,
      });
      expect(ok.status).toBe(200);
      const project = await call(
        'get',
        `/projects/${ok.body.projectId}`,
        lecturerA2.token,
      );
      expect(project.body.supervisors[0].id).toBe(lecturerA2.id);
      // Admin approval with the default (preferred) supervisor.
      const viaAdmin = await review(adminA.token, id, { decision: 'APPROVE' });
      expect(viaAdmin.status).toBe(200);
    });

    it('requires a preferred lecturer when the pinned workflow demands one', async () => {
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [topic(true, true)]);
      const s = await student();
      const missing = await register(s.token, term);
      expect(missing.status).toBe(400);
      const foreign = await register(s.token, term, {
        preferredLecturerId: (await actor('LECTURER', uniB, 'lecturer-b')).id,
      });
      expect(foreign.status).toBe(404);
      const ok = await register(s.token, term, {
        preferredLecturerId: lecturerA.id,
      });
      expect(ok.status).toBe(201);
    });
  });

  describe('duplicate prevention', () => {
    it('creates exactly one project when approval is repeated or concurrent', async () => {
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [topic(true)]);
      const s = await student();
      const reg = await register(s.token, term, {
        preferredLecturerId: lecturerA.id,
      });
      const id = reg.body.id as string;
      const before = await count('projects');

      const results = await Promise.all([
        review(lecturerA.token, id, { decision: 'APPROVE' }),
        review(adminA.token, id, { decision: 'APPROVE' }),
      ]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      expect(await count('projects')).toBe(before + 1);
      expect(
        (await review(lecturerA.token, id, { decision: 'APPROVE' })).status,
      ).toBe(409);
      expect(await count('projects')).toBe(before + 1);

      const again = await register(s.token, term);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('STUDENT_ALREADY_HAS_PROJECT');
    });
  });

  describe('closed terms and disabled components', () => {
    it('blocks registration and review in a closed term', async () => {
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [topic(true)]);
      const s = await student();
      const reg = await register(s.token, term, {
        preferredLecturerId: lecturerA.id,
      });
      await sql.query(
        `UPDATE academic_terms SET status = 'CLOSED', updated_at = now() WHERE id = $1`,
        [term],
      );
      const blocked = await review(lecturerA.token, reg.body.id, {
        decision: 'APPROVE',
      });
      expect(blocked.status).toBe(409);
      expect(blocked.body.code).toBe('TERM_CLOSED');
      const submit = await register((await student()).token, term);
      expect(submit.body.code).toBe('TERM_CLOSED');
      const direct = await call('post', '/projects', adminA.token, {
        termId: term,
        title: 'P',
        studentIds: [s.id],
        supervisorIds: [lecturerA.id],
      });
      expect(direct.body.code).toBe('TERM_CLOSED');
    });

    it('rejects registration when Topic Registration is disabled, and allows direct creation', async () => {
      const term = await newTerm(uniA);
      const v1 = await publish(adminA.token, term, [
        TOPIC_OFF,
        progress('WEEKLY'),
      ]);
      const s = await student();
      expect((await register(s.token, term)).body.code).toBe(
        'REGISTRATION_NOT_AVAILABLE',
      );
      const direct = await call('post', '/projects', adminA.token, {
        termId: term,
        title: 'Admin created',
        studentIds: [s.id],
        supervisorIds: [lecturerA.id, lecturerA2.id],
      });
      expect(direct.status).toBe(201);
      expect(direct.body).toMatchObject({
        source: 'ADMIN_CREATED',
        workflowVersion: v1.version,
      });
      expect(direct.body.supervisors).toHaveLength(2);
      const topicSnap = direct.body.workflowSnapshot.components.find(
        (c: { key: string }) => c.key === 'TOPIC_REGISTRATION',
      );
      expect(topicSnap.enabled).toBe(false);

      const duplicate = await call('post', '/projects', adminA.token, {
        termId: term,
        title: 'Again',
        studentIds: [s.id],
        supervisorIds: [lecturerA.id],
      });
      expect(duplicate.body.code).toBe('STUDENT_ALREADY_HAS_PROJECT');
    });

    it('refuses direct creation while Topic Registration is enabled', async () => {
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [topic(true)]);
      const res = await call('post', '/projects', adminA.token, {
        termId: term,
        title: 'P',
        studentIds: [(await student()).id],
        supervisorIds: [lecturerA.id],
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('DIRECT_CREATION_NOT_ALLOWED');
    });
  });

  describe('authorization and tenant isolation', () => {
    it('denies cross-tenant and wrong-role project access', async () => {
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [TOPIC_OFF]);
      const s = await student();
      const created = await call('post', '/projects', adminA.token, {
        termId: term,
        title: 'Iso',
        studentIds: [s.id],
        supervisorIds: [lecturerA.id],
      });
      const id = created.body.id as string;

      expect((await call('get', `/projects/${id}`, adminB.token)).status).toBe(
        404,
      );
      expect(
        (await call('get', `/projects/${id}`, studentB.token)).status,
      ).toBe(404);
      expect(
        (await call('get', `/projects/${id}`, lecturerA2.token)).status,
      ).toBe(404);
      expect(
        (await call('get', `/projects/${id}`, (await student()).token)).status,
      ).toBe(404);
      expect(
        (await call('get', `/projects/${id}`, lecturerA.token)).status,
      ).toBe(200);
      expect((await call('get', `/projects/${id}`, null)).status).toBe(401);

      // Foreign term, student and lecturer ids are not trusted.
      const termB = await newTerm(uniB);
      await publish(adminB.token, termB, [TOPIC_OFF]);
      for (const body of [
        { termId: termB, studentIds: [s.id], supervisorIds: [lecturerA.id] },
        {
          termId: term,
          studentIds: [studentB.id],
          supervisorIds: [lecturerA.id],
        },
        {
          termId: term,
          studentIds: [s.id],
          supervisorIds: [(await actor('LECTURER', uniB, 'lect-b2')).id],
        },
      ]) {
        const res = await call('post', '/projects', adminA.token, {
          title: 'x',
          ...body,
        });
        expect(res.status).toBe(404);
      }
      for (const token of [s.token, lecturerA.token]) {
        expect(
          (
            await call('post', '/projects', token, {
              termId: term,
              title: 'x',
              studentIds: [s.id],
              supervisorIds: [lecturerA.id],
            })
          ).status,
        ).toBe(403);
      }
      expect((await register(adminA.token, term)).status).toBe(403);
      expect((await register(lecturerA.token, term)).status).toBe(403);
      expect((await register(s.token, termB)).status).toBe(404);
    });

    it('scopes lists by role', async () => {
      const mine = await call('get', '/projects', lecturerA.token);
      expect(mine.status).toBe(200);
      expect(
        mine.body.items.every((p: { supervisors: { id: string }[] }) =>
          p.supervisors.some((l) => l.id === lecturerA.id),
        ),
      ).toBe(true);
      const bList = await call('get', '/projects', adminB.token);
      expect(bList.body.total).toBe(0);
      const none = await call('get', '/registrations', studentB.token);
      expect(none.body.total).toBe(0);
      const all = await call('get', '/registrations', adminA.token);
      expect(all.body.total).toBeGreaterThan(0);
    });
  });
});
