import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type pg from 'pg';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { WORKFLOW_COMPONENT_DEFINITION_SEEDS } from '../../src/database/seed/workflow-component-definitions.data.js';
import { createProjectTransaction } from '../../src/projects/project-creation-transaction.js';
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

const topic = {
  key: 'TOPIC_REGISTRATION',
  enabled: true,
  settings: { lecturerApprovalRequired: true, requireLecturerPreference: true },
};
const progress = (frequency: 'WEEKLY' | 'BIWEEKLY') => ({
  key: 'PROGRESS_REPORTING',
  enabled: true,
  settings: { frequency, dueDayOfWeek: 5, allowLateSubmission: false },
});
const TOPIC_OFF = { key: 'TOPIC_REGISTRATION', enabled: false };

describe('Milestone 5 extension: groups, withdrawal, cancellation, graduation (disposable PostgreSQL)', () => {
  let db: TestDatabase;
  let sql: pg.Client;
  let env: ReturnType<typeof configureAuthEnvironment>;
  let app: TestApp;
  let uniA: string;
  let uniB: string;
  let adminA: Actor;
  let adminB: Actor;
  let lecturerA: Actor;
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
      email: `${name}@grp.test`,
    });
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: seeded.email, password: seeded.password });
    expect(res.status).toBe(200);
    return { id: seeded.id, token: res.body.accessToken as string };
  };
  const student = (universityId = uniA) =>
    actor('STUDENT', universityId, `student-${++counter}`);
  const newTerm = async (universityId: string) => {
    const code = `g-${++counter}`;
    const { rows } = await sql.query<{ id: string }>(
      `INSERT INTO academic_terms (university_id, code, name, start_date, end_date, status, updated_at)
       VALUES ($1, $2, $2, '2026-09-01', '2027-01-15', 'ACTIVE', now()) RETURNING id`,
      [universityId, code],
    );
    return rows[0].id;
  };
  const publish = async (term: string, components: object[]) => {
    const draft = `/admin/terms/${term}/workflow/draft`;
    expect(
      (await call('put', draft, adminA.token, { components })).status,
    ).toBe(200);
    const res = await call('post', `${draft}/publish`, adminA.token);
    expect(res.status).toBe(200);
    return res.body as { id: string; version: number };
  };
  const termWithTopic = async () => {
    const term = await newTerm(uniA);
    const v = await publish(term, [topic, progress('BIWEEKLY')]);
    return { term, v };
  };
  const register = (token: string, termId: string, extra: object = {}) =>
    call('post', '/registrations', token, {
      termId,
      title: 'Group topic',
      description: 'Short description',
      preferredLecturerId: lecturerA.id,
      ...extra,
    });
  const review = async (token: string, id: string, body: object = {}) =>
    call('post', `/registrations/${id}/review`, token, {
      decision: 'APPROVE',
      ...body,
    });
  const respond = (token: string, id: string, decision: string) =>
    call('post', `/registrations/${id}/respond`, token, { decision });
  const withdraw = (token: string, id: string) =>
    call('post', `/registrations/${id}/withdraw`, token, {});
  const cancel = (token: string, id: string, reason = 'External decision') =>
    call('post', `/projects/${id}/cancel`, token, { reason });
  const count = async (table: string): Promise<number> =>
    Number(
      (await sql.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`))
        .rows[0].n,
    );
  const approvedGroup = async (term: string, members: Actor[], rep: Actor) => {
    const reg = await register(rep.token, term, {
      memberStudentIds: members.map((m) => m.id),
    });
    expect(reg.status).toBe(201);
    for (const m of members) {
      expect((await respond(m.token, reg.body.id, 'CONFIRM')).status).toBe(200);
    }
    const approved = await review(lecturerA.token, reg.body.id);
    expect(approved.status).toBe(200);
    return approved.body.projectId as string;
  };
  const resubmittedGroup = async () => {
    const { term, v } = await termWithTopic();
    const [rep, member] = [await student(), await student()];
    const reg = await register(rep.token, term, {
      memberStudentIds: [member.id],
    });
    expect(reg.status).toBe(201);
    const id = reg.body.id as string;
    expect((await respond(member.token, id, 'CONFIRM')).status).toBe(200);
    expect(
      (
        await review(lecturerA.token, id, {
          decision: 'REQUEST_REVISION',
          comment: 'Please refine',
        })
      ).status,
    ).toBe(200);
    const title = `Refined group topic ${term}`;
    const resubmitted = await call(
      'post',
      `/registrations/${id}/resubmit`,
      rep.token,
      {
        title,
        description: 'Refined description',
      },
    );
    expect(resubmitted.status).toBe(200);
    expect(resubmitted.body).toMatchObject({
      status: 'PENDING',
      projectId: null,
      allMembersConfirmed: true,
    });
    return { id, term, v, rep, member, title };
  };
  const approvalAudit = (id: string) =>
    sql.query(
      `SELECT actor_id, university_id, action, entity_type, details
         FROM audit_logs WHERE entity_id = $1`,
      [id],
    );
  const approvalNotices = (title: string) =>
    sql.query(
      `SELECT recipient_id, university_id FROM notifications
        WHERE subject = $1 AND message = 'Topic registration approved and project created.'
        ORDER BY recipient_id`,
      [title],
    );
  const approvalRecordCounts = async () =>
    (
      await sql.query<{ projects: number }>(`
        SELECT (SELECT count(*)::int FROM projects) AS projects,
               (SELECT count(*)::int FROM project_students) AS students,
               (SELECT count(*)::int FROM project_supervisors) AS supervisors,
               (SELECT count(*)::int FROM project_workflow_snapshots) AS snapshots,
               (SELECT count(*)::int FROM project_workflow_component_snapshots) AS components
      `)
    ).rows[0];
  const complete = (projectId: string) =>
    sql.query(`UPDATE projects SET status = 'COMPLETED' WHERE id = $1`, [
      projectId,
    ]);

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
    uniA = await seedUniversity(sql, { code: 'gr-a' });
    uniB = await seedUniversity(sql, { code: 'gr-b' });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<TestApp>();
    configureApp(app);
    await app.init();
    adminA = await actor('UNIVERSITY_ADMIN', uniA, 'admin-a');
    adminB = await actor('UNIVERSITY_ADMIN', uniB, 'admin-b');
    lecturerA = await actor('LECTURER', uniA, 'lecturer-a');
    studentB = await student(uniB);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await sql?.end();
    env?.restore();
    await db?.drop();
  });

  describe('group registration and confirmation', () => {
    it('blocks cross-term pending or revision claims for direct creation and a new representative request', async () => {
      const { term } = await termWithTopic();
      const next = await termWithTopic();
      const directTerm = await newTerm(uniA);
      await publish(directTerm, [TOPIC_OFF]);
      const [rep, member, free] = [
        await student(),
        await student(),
        await student(),
      ];
      const pending = await register(rep.token, term, {
        memberStudentIds: [member.id],
      });
      expect(pending.status).toBe(201);
      expect(
        (await respond(member.token, pending.body.id, 'CONFIRM')).status,
      ).toBe(200);
      const direct = () =>
        call('post', '/projects', adminA.token, {
          termId: directTerm,
          title: 'Direct eligibility',
          studentIds: [free.id, member.id],
          supervisorIds: [lecturerA.id],
        });
      expect((await direct()).body.code).toBe('OPEN_REGISTRATION_EXISTS');
      expect((await register(rep.token, next.term)).body.code).toBe(
        'OPEN_REGISTRATION_EXISTS',
      );
      expect(
        (
          await review(lecturerA.token, pending.body.id, {
            decision: 'REQUEST_REVISION',
            comment: 'Clarify the proposal',
          })
        ).status,
      ).toBe(200);
      expect((await direct()).body.code).toBe('OPEN_REGISTRATION_EXISTS');
      expect((await register(rep.token, next.term)).body.code).toBe(
        'OPEN_REGISTRATION_EXISTS',
      );
      expect((await withdraw(rep.token, pending.body.id)).status).toBe(200);
      expect((await direct()).status).toBe(201);
      expect((await register(member.token, next.term)).body.code).toBe(
        'STUDENT_ALREADY_HAS_PROJECT',
      );
      expect(
        (
          await register(rep.token, next.term, {
            memberStudentIds: [member.id],
          })
        ).body.code,
      ).toBe('STUDENT_ALREADY_HAS_PROJECT');
    });

    it('preserves the baseline invitation claim and rechecks an acquired project on acceptance', async () => {
      const { term } = await termWithTopic();
      const directTerm = await newTerm(uniA);
      await publish(directTerm, [TOPIC_OFF]);
      const [rep, member] = [await student(), await student()];
      const pending = await register(rep.token, term, {
        memberStudentIds: [member.id],
      });
      expect(pending.status).toBe(201);
      expect((await register(member.token, term)).body.code).toBe(
        'OPEN_REGISTRATION_EXISTS',
      );
      const created = await call('post', '/projects', adminA.token, {
        termId: directTerm,
        title: 'Other term',
        studentIds: [member.id],
        supervisorIds: [lecturerA.id],
      });
      expect(created.status).toBe(201);
      expect(
        (await respond(member.token, pending.body.id, 'CONFIRM')).body.code,
      ).toBe('STUDENT_ALREADY_HAS_PROJECT');
    });

    it('creates at most one project for a shared member in concurrent lecturer/admin approvals and direct creation', async () => {
      const a = await termWithTopic();
      const b = await termWithTopic();
      const directTerm = await newTerm(uniA);
      await publish(directTerm, [TOPIC_OFF]);
      const [one, two, shared] = [
        await student(),
        await student(),
        await student(),
      ];
      const first = await register(one.token, a.term, {
        memberStudentIds: [shared.id],
      });
      const second = await register(two.token, b.term, {
        memberStudentIds: [shared.id],
      });
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      for (const request of [first, second]) {
        expect(
          (await respond(shared.token, request.body.id, 'CONFIRM')).status,
        ).toBe(200);
      }
      const before = await count('projects');
      const results = await Promise.all([
        review(lecturerA.token, first.body.id),
        review(adminA.token, second.body.id, { supervisorId: lecturerA.id }),
        call('post', '/projects', adminA.token, {
          termId: directTerm,
          title: 'Competing direct project',
          studentIds: [shared.id],
          supervisorIds: [lecturerA.id],
        }),
      ]);
      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        200, 409, 409,
      ]);
      expect(await count('projects')).toBe(before + 1);
      expect(
        (
          await call('post', '/projects', adminA.token, {
            termId: directTerm,
            title: 'Another direct project',
            studentIds: [shared.id],
            supervisorIds: [lecturerA.id],
          })
        ).body.code,
      ).toBe('STUDENT_ALREADY_HAS_PROJECT');
    });

    it('rechecks overlapping groups across independent connections when the winning approval holds student locks', async () => {
      const a = await termWithTopic();
      const b = await termWithTopic();
      const directTerm = await newTerm(uniA);
      await publish(directTerm, [TOPIC_OFF]);
      const one = await student();
      const two = await student();
      const sharedA = await student();
      const sharedB = await student();
      const first = await register(one.token, a.term, {
        memberStudentIds: [sharedA.id, sharedB.id],
        title: 'Winning contended registration',
      }).expect(201);
      const second = await register(two.token, b.term, {
        memberStudentIds: [sharedB.id, sharedA.id],
        title: 'Losing contended registration',
      }).expect(201);
      for (const member of [sharedA, sharedB]) {
        for (const registration of [first, second]) {
          await respond(member.token, registration.body.id, 'CONFIRM').expect(
            200,
          );
        }
      }

      const otherApps: TestApp[] = [];
      let winner: ReturnType<typeof review> | undefined;
      try {
        for (let index = 0; index < 2; index++) {
          const module = await Test.createTestingModule({
            imports: [AppModule],
          }).compile();
          const replica = module.createNestApplication<TestApp>();
          otherApps.push(replica);
          configureApp(replica);
          await replica.init();
        }
        await sql.query(`
          CREATE FUNCTION delay_contended_approval() RETURNS trigger
          LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(2.6); RETURN NULL; END; $$;
          CREATE TRIGGER delay_contended_project AFTER INSERT ON projects
          FOR EACH STATEMENT EXECUTE FUNCTION delay_contended_approval();
          CREATE TRIGGER delay_contended_notices AFTER INSERT ON notifications
          FOR EACH STATEMENT EXECUTE FUNCTION delay_contended_approval();
        `);

        winner = review(lecturerA.token, first.body.id);
        const winningResponse = winner.then((response) => response);
        const deadline = performance.now() + 4_000;
        let holdsStudentLocks = false;
        while (!holdsStudentLocks && performance.now() < deadline) {
          const { rows } = await sql.query<{ writing: boolean }>(`
            SELECT EXISTS (
              SELECT FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event = 'PgSleep'
                AND query LIKE 'INSERT INTO %"projects"%'
            ) AS writing
          `);
          holdsStudentLocks = rows[0].writing;
          if (!holdsStudentLocks) await delay(20);
        }
        expect(holdsStudentLocks).toBe(true);

        const [approved, competingReview, direct] = await Promise.all([
          winningResponse,
          request(otherApps[0].getHttpServer())
            .post(`/api/v1/registrations/${second.body.id}/review`)
            .set('Authorization', `Bearer ${adminA.token}`)
            .send({ decision: 'APPROVE', supervisorId: lecturerA.id }),
          request(otherApps[1].getHttpServer())
            .post('/api/v1/projects')
            .set('Authorization', `Bearer ${adminA.token}`)
            .send({
              termId: directTerm,
              title: 'Contending direct project',
              studentIds: [sharedB.id, sharedA.id],
              supervisorIds: [lecturerA.id],
            }),
        ]);
        expect([
          approved.status,
          competingReview.status,
          direct.status,
        ]).toEqual([200, 409, 409]);
        expect([competingReview.body.code, direct.body.code]).toEqual([
          'STUDENT_ALREADY_HAS_PROJECT',
          'STUDENT_ALREADY_HAS_PROJECT',
        ]);
        const { rows } = await sql.query(
          `SELECT DISTINCT p.id FROM projects p JOIN project_students s ON s.project_id = p.id
           WHERE p.status = 'IN_PROGRESS' AND s.student_id = ANY($1::uuid[])`,
          [[sharedA.id, sharedB.id]],
        );
        expect(rows).toEqual([{ id: approved.body.projectId }]);
        expect((await approvalAudit(first.body.id)).rows).toHaveLength(1);
        expect((await approvalAudit(second.body.id)).rows).toHaveLength(0);
        expect((await approvalNotices(first.body.title)).rows).toHaveLength(3);
        expect((await approvalNotices(second.body.title)).rows).toHaveLength(0);
        expect(
          (await call('get', `/registrations/${second.body.id}`, two.token))
            .body,
        ).toMatchObject({
          status: 'PENDING',
          projectId: null,
        });
      } finally {
        if (winner) await winner;
        await Promise.all(otherApps.map((replica) => replica.close()));
        await sql.query(`
          DROP TRIGGER IF EXISTS delay_contended_notices ON notifications;
          DROP TRIGGER IF EXISTS delay_contended_project ON projects;
          DROP FUNCTION IF EXISTS delay_contended_approval();
        `);
      }
    });

    it('retries a P2028 that occurs before transaction work starts on a busy pool', async () => {
      const client = app.get(DatabaseService).getClient();
      let markOccupied!: () => void;
      const occupied = new Promise<void>((resolve) => {
        markOccupied = resolve;
      });
      let releaseHolder!: () => void;
      const release = new Promise<void>((resolve) => {
        releaseHolder = resolve;
      });
      const holder = client.$transaction(
        async () => {
          markOccupied();
          await release;
        },
        { timeout: 15_000 },
      );
      try {
        await occupied;
        let nativeStarted = false;
        let retryExecutions = 0;
        const original = client.$transaction(
          async () => {
            nativeStarted = true;
          },
          { maxWait: 2_000 },
        );
        const retried = createProjectTransaction(client, async (tx) => {
          retryExecutions++;
          return tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok`;
        });
        const [, result] = await Promise.all([
          expect(original).rejects.toMatchObject({ code: 'P2028' }),
          retried,
          delay(2_400).then(() => releaseHolder()),
        ]);
        expect(nativeStarted).toBe(false);
        expect(retryExecutions).toBe(1);
        expect(result).toEqual([{ ok: 1 }]);
      } finally {
        releaseHolder();
        await holder;
      }
    });

    it('approves a resubmitted two-student group when database latency exceeds the Prisma default', async () => {
      const { id, term, v, rep, member, title } = await resubmittedGroup();
      await publish(term, [topic, progress('WEEKLY')]);
      // Keep each statement within the 3 s query timeout while the transaction
      // exceeds Prisma's default 5 s. Triggers run only in disposable PostgreSQL.
      await sql.query(`
        CREATE FUNCTION delay_registration_approval() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(2.6); RETURN NULL; END; $$;
        CREATE TRIGGER delay_project_insert AFTER INSERT ON projects
        FOR EACH STATEMENT EXECUTE FUNCTION delay_registration_approval();
        CREATE TRIGGER delay_notification_insert AFTER INSERT ON notifications
        FOR EACH STATEMENT EXECUTE FUNCTION delay_registration_approval();
      `);
      const result = await review(lecturerA.token, id).finally(async () => {
        await sql.query(`
          DROP TRIGGER delay_notification_insert ON notifications;
          DROP TRIGGER delay_project_insert ON projects;
          DROP FUNCTION delay_registration_approval();
        `);
      });
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ status: 'APPROVED', title });
      expect(
        (result.body.events as { type: string }[]).map(({ type }) => type),
      ).toEqual(['SUBMITTED', 'REVISION_REQUESTED', 'RESUBMITTED', 'APPROVED']);
      const projectId = result.body.projectId as string;
      const project = await call('get', `/projects/${projectId}`, member.token);
      expect(project.status).toBe(200);
      expect(
        (project.body.students as { id: string }[]).map((s) => s.id).sort(),
      ).toEqual([rep.id, member.id].sort());
      expect(project.body).toMatchObject({
        source: 'ONLINE_REGISTRATION',
        supervisors: [{ id: lecturerA.id }],
        workflowSnapshot: {
          sourceConfigurationId: v.id,
          configurationVersion: v.version,
        },
      });
      expect(project.body.workflowSnapshot.components).toContainEqual({
        ...progress('BIWEEKLY'),
        definitionVersion: 1,
      });
      expect((await approvalAudit(id)).rows).toEqual([
        {
          actor_id: lecturerA.id,
          university_id: uniA,
          action: 'REGISTRATION_APPROVED',
          entity_type: 'registration_request',
          details: { projectId },
        },
      ]);
      expect((await approvalNotices(title)).rows).toEqual(
        [rep.id, member.id].sort().map((recipient_id) => ({
          recipient_id,
          university_id: uniA,
        })),
      );
    });

    it('rolls back a late approval failure and commits exactly once on concurrent retry', async () => {
      const { id, rep, title } = await resubmittedGroup();
      const before = await approvalRecordCounts();
      await sql.query(`
        CREATE FUNCTION reject_approval_notices() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Injected notification failure'; END; $$;
        CREATE TRIGGER reject_notification_insert AFTER INSERT ON notifications
        FOR EACH STATEMENT EXECUTE FUNCTION reject_approval_notices();
      `);
      const failed = await review(lecturerA.token, id).finally(async () => {
        await sql.query(`
          DROP TRIGGER reject_notification_insert ON notifications;
          DROP FUNCTION reject_approval_notices();
        `);
      });
      expect(failed.status).toBe(500);
      const pending = await call('get', `/registrations/${id}`, rep.token);
      expect(pending.status).toBe(200);
      expect(pending.body).toMatchObject({
        status: 'PENDING',
        projectId: null,
        allMembersConfirmed: true,
      });
      expect(
        (pending.body.events as { type: string }[]).map(({ type }) => type),
      ).toEqual(['SUBMITTED', 'REVISION_REQUESTED', 'RESUBMITTED']);
      expect(await approvalRecordCounts()).toEqual(before);
      expect((await approvalAudit(id)).rows).toEqual([]);
      expect((await approvalNotices(title)).rows).toEqual([]);

      const results = await Promise.all([
        review(lecturerA.token, id),
        review(lecturerA.token, id),
      ]);
      expect(results.map(({ status }) => status).sort((a, b) => a - b)).toEqual(
        [200, 409],
      );
      expect(results.find(({ status }) => status === 409)?.body.code).toBe(
        'REGISTRATION_NOT_REVIEWABLE',
      );
      expect(await count('projects')).toBe(before.projects + 1);
      expect((await approvalAudit(id)).rows).toHaveLength(1);
      expect((await approvalNotices(title)).rows).toHaveLength(2);
    });

    it('keeps individual registration as the one-member case', async () => {
      const { term } = await termWithTopic();
      const s = await student();
      const reg = await register(s.token, term);
      expect(reg.status).toBe(201);
      expect(reg.body.members).toHaveLength(1);
      expect(reg.body.allMembersConfirmed).toBe(true);
      const approved = await review(lecturerA.token, reg.body.id);
      const project = await call(
        'get',
        `/projects/${approved.body.projectId}`,
        s.token,
      );
      expect(project.body.students).toHaveLength(1);
    });

    it('requires every member to confirm, then creates one project with a shared v1 snapshot', async () => {
      const { term, v } = await termWithTopic();
      const [rep, m1, m2] = [await student(), await student(), await student()];
      const reg = await register(rep.token, term, {
        memberStudentIds: [m1.id, m2.id],
      });
      expect(reg.status).toBe(201);
      expect(reg.body.members).toHaveLength(3);
      expect(reg.body.allMembersConfirmed).toBe(false);

      // Members see the registration and only they can respond.
      expect(
        (await call('get', `/registrations/${reg.body.id}`, m1.token)).status,
      ).toBe(200);
      expect((await respond(rep.token, reg.body.id, 'CONFIRM')).status).toBe(
        409,
      );
      expect(
        (await respond(lecturerA.token, reg.body.id, 'CONFIRM')).status,
      ).toBe(403);

      const early = await review(lecturerA.token, reg.body.id);
      expect(early.status).toBe(409);
      expect(early.body.code).toBe('MEMBERS_NOT_CONFIRMED');

      expect((await respond(m1.token, reg.body.id, 'CONFIRM')).status).toBe(
        200,
      );
      expect((await respond(m2.token, reg.body.id, 'CONFIRM')).status).toBe(
        200,
      );

      // A later publication must not change the pinned version.
      await publish(term, [topic, progress('WEEKLY')]);
      const before = await count('projects');
      const approved = await review(lecturerA.token, reg.body.id);
      expect(approved.status).toBe(200);
      expect(await count('projects')).toBe(before + 1);
      const project = await call(
        'get',
        `/projects/${approved.body.projectId}`,
        m2.token,
      );
      expect(
        project.body.students.map((s: { id: string }) => s.id).sort(),
      ).toEqual([rep.id, m1.id, m2.id].sort());
      expect(project.body.workflowSnapshot.configurationVersion).toBe(
        v.version,
      );
      expect(
        (
          await sql.query(
            `SELECT count(*)::int AS n FROM project_workflow_snapshots WHERE project_id = $1`,
            [approved.body.projectId],
          )
        ).rows[0].n,
      ).toBe(1);
    });

    it('blocks approval after a member declines', async () => {
      const { term } = await termWithTopic();
      const [rep, m1] = [await student(), await student()];
      const reg = await register(rep.token, term, {
        memberStudentIds: [m1.id],
      });
      expect((await respond(m1.token, reg.body.id, 'DECLINE')).status).toBe(
        200,
      );
      const res = await review(lecturerA.token, reg.body.id);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('MEMBERS_NOT_CONFIRMED');
      // The representative can withdraw and the declining member is free again.
      expect((await withdraw(rep.token, reg.body.id)).status).toBe(200);
      expect((await register(m1.token, term)).status).toBe(201);
    });

    it('rejects duplicate, cross-tenant, conflicting and self members', async () => {
      const { term } = await termWithTopic();
      const [rep, m1, busy] = [
        await student(),
        await student(),
        await student(),
      ];
      expect(
        (await register(rep.token, term, { memberStudentIds: [m1.id, m1.id] }))
          .status,
      ).toBe(400);
      expect(
        (await register(rep.token, term, { memberStudentIds: [rep.id] }))
          .status,
      ).toBe(400);
      expect(
        (await register(rep.token, term, { memberStudentIds: [studentB.id] }))
          .status,
      ).toBe(404);
      expect(
        (await register(rep.token, term, { memberStudentIds: [lecturerA.id] }))
          .status,
      ).toBe(404);

      expect((await register(busy.token, term)).status).toBe(201);
      const conflict = await register(rep.token, term, {
        memberStudentIds: [busy.id],
      });
      expect(conflict.status).toBe(409);
      expect(conflict.body.code).toBe('OPEN_REGISTRATION_EXISTS');
      expect(await register(m1.token, term)).toMatchObject({ status: 201 });
    });

    it('lets only the representative resubmit', async () => {
      const { term } = await termWithTopic();
      const [rep, m1] = [await student(), await student()];
      const reg = await register(rep.token, term, {
        memberStudentIds: [m1.id],
      });
      await review(lecturerA.token, reg.body.id, {
        decision: 'REQUEST_REVISION',
        comment: 'Please refine',
      });
      const body = { title: 'Refined', description: 'Refined description' };
      expect(
        (
          await call(
            'post',
            `/registrations/${reg.body.id}/resubmit`,
            m1.token,
            body,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await call(
            'post',
            `/registrations/${reg.body.id}/resubmit`,
            rep.token,
            body,
          )
        ).status,
      ).toBe(200);
    });
  });

  describe('withdrawal', () => {
    it('is representative-only, allowed before approval, and keeps history', async () => {
      const { term } = await termWithTopic();
      const [rep, m1] = [await student(), await student()];
      const reg = await register(rep.token, term, {
        memberStudentIds: [m1.id],
      });
      expect((await withdraw(m1.token, reg.body.id)).status).toBe(403);
      expect((await withdraw(lecturerA.token, reg.body.id)).status).toBe(403);
      expect((await withdraw(adminA.token, reg.body.id)).status).toBe(403);
      expect((await withdraw(studentB.token, reg.body.id)).status).toBe(404);

      const done = await withdraw(rep.token, reg.body.id);
      expect(done.status).toBe(200);
      expect(done.body.status).toBe('WITHDRAWN');
      expect(done.body.events.at(-1).type).toBe('WITHDRAWN');
      expect((await withdraw(rep.token, reg.body.id)).body.code).toBe(
        'REGISTRATION_NOT_WITHDRAWABLE',
      );
      const approve = await review(lecturerA.token, reg.body.id);
      expect(approve.status).toBe(409);
      expect(
        (await call('get', `/registrations/${reg.body.id}`, rep.token)).status,
      ).toBe(200);

      // Re-registration after withdrawal, including for the former member.
      expect((await register(rep.token, term)).status).toBe(201);
      expect((await register(m1.token, term)).status).toBe(201);
    });

    it('allows withdrawal from REVISION_REQUESTED but not after approval or rejection', async () => {
      const { term } = await termWithTopic();
      const [a, b, c] = [await student(), await student(), await student()];
      const revise = await register(a.token, term);
      await review(lecturerA.token, revise.body.id, {
        decision: 'REQUEST_REVISION',
        comment: 'x',
      });
      expect((await withdraw(a.token, revise.body.id)).status).toBe(200);

      const approved = await register(b.token, term);
      await review(lecturerA.token, approved.body.id);
      expect((await withdraw(b.token, approved.body.id)).body.code).toBe(
        'REGISTRATION_NOT_WITHDRAWABLE',
      );

      const rejected = await register(c.token, term);
      await review(lecturerA.token, rejected.body.id, {
        decision: 'REJECT',
        comment: 'No',
      });
      expect((await withdraw(c.token, rejected.body.id)).body.code).toBe(
        'REGISTRATION_NOT_WITHDRAWABLE',
      );
      // Rejected is historical: the student may register again.
      expect((await register(c.token, term)).status).toBe(201);
    });

    it('lets exactly one of a concurrent withdrawal and approval win', async () => {
      const { term } = await termWithTopic();
      const s = await student();
      const reg = await register(s.token, term);
      const before = await count('projects');
      const results = await Promise.all([
        withdraw(s.token, reg.body.id),
        review(lecturerA.token, reg.body.id),
      ]);
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 409,
      ]);
      const status = (
        await sql.query(
          `SELECT status FROM registration_requests WHERE id = $1`,
          [reg.body.id],
        )
      ).rows[0].status as string;
      expect(await count('projects')).toBe(
        before + (status === 'APPROVED' ? 1 : 0),
      );
    });
  });

  describe('project cancellation', () => {
    it('is University Admin-only, requires a reason and keeps all records', async () => {
      const { term, v } = await termWithTopic();
      const [rep, m1] = [await student(), await student()];
      const projectId = await approvedGroup(term, [m1], rep);

      for (const token of [rep.token, m1.token, lecturerA.token]) {
        expect((await cancel(token, projectId)).status).toBe(403);
      }
      expect((await cancel(adminB.token, projectId)).status).toBe(404);
      expect((await cancel(adminA.token, projectId, '   ')).status).toBe(400);

      const res = await cancel(adminA.token, projectId, 'Withdrew externally');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('CANCELLED');
      expect(res.body.readOnly).toBe(true);
      expect(res.body.cancellation).toMatchObject({
        reason: 'Withdrew externally',
        cancelledBy: { id: adminA.id },
      });
      expect(res.body.students).toHaveLength(2);
      expect(res.body.supervisors).toHaveLength(1);
      expect(res.body.workflowSnapshot.configurationVersion).toBe(v.version);

      const again = await cancel(adminA.token, projectId);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('PROJECT_NOT_CANCELLABLE');

      // Memberships stay as history but are released for re-registration.
      expect(
        (
          await sql.query(
            `SELECT count(*)::int AS n FROM project_students WHERE project_id = $1`,
            [projectId],
          )
        ).rows[0].n,
      ).toBe(2);
      expect((await register(rep.token, term)).status).toBe(201);
      await expect(
        sql.query(`DELETE FROM project_students WHERE project_id = $1`, [
          projectId,
        ]),
      ).rejects.toThrow();
      await expect(
        sql.query(`UPDATE projects SET title = 'x' WHERE id = $1`, [projectId]),
      ).rejects.toThrow();
    });

    it('does not cancel COMPLETED projects', async () => {
      const { term } = await termWithTopic();
      const s = await student();
      const projectId = await approvedGroup(term, [], s);
      await complete(projectId);
      const res = await cancel(adminA.token, projectId);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PROJECT_NOT_CANCELLABLE');
    });
  });

  describe('CLOSED term cleanup exceptions', () => {
    it('allows only withdrawal and cancellation, nothing else', async () => {
      const { term } = await termWithTopic();
      const [s1, s2, s3] = [await student(), await student(), await student()];
      const projectId = await approvedGroup(term, [], s1);
      const pending = await register(s2.token, term);
      const toApprove = await register(s3.token, term);
      expect(pending.status).toBe(201);
      await sql.query(
        `UPDATE academic_terms SET status = 'CLOSED', updated_at = now() WHERE id = $1`,
        [term],
      );

      const approve = await review(lecturerA.token, toApprove.body.id);
      expect(approve.body.code).toBe('TERM_CLOSED');
      expect((await register((await student()).token, term)).body.code).toBe(
        'TERM_CLOSED',
      );
      expect(
        (
          await call('post', '/projects', adminA.token, {
            termId: term,
            title: 'P',
            studentIds: [s2.id],
            supervisorIds: [lecturerA.id],
          })
        ).body.code,
      ).toBe('TERM_CLOSED');

      expect((await withdraw(lecturerA.token, pending.body.id)).status).toBe(
        403,
      );
      expect((await withdraw(adminA.token, pending.body.id)).status).toBe(403);
      const w = await withdraw(s2.token, pending.body.id);
      expect(w.status).toBe(200);
      expect(w.body.status).toBe('WITHDRAWN');
      expect((await withdraw(s2.token, pending.body.id)).status).toBe(409);

      expect((await cancel(s1.token, projectId)).status).toBe(403);
      expect((await cancel(adminB.token, projectId)).status).toBe(404);
      const c = await cancel(adminA.token, projectId);
      expect(c.status).toBe(200);
      expect(c.body.status).toBe('CANCELLED');
      expect((await cancel(adminA.token, projectId)).body.code).toBe(
        'PROJECT_NOT_CANCELLABLE',
      );

      // The term stays closed: no re-registration there.
      expect((await register(s2.token, term)).body.code).toBe('TERM_CLOSED');
    });
  });

  describe('graduation eligibility', () => {
    it('blocks completed students from registration, groups and direct creation in any term', async () => {
      const { term } = await termWithTopic();
      const [rep, m1] = [await student(), await student()];
      const projectId = await approvedGroup(term, [m1], rep);
      await complete(projectId);

      const otherTerm = await termWithTopic();
      for (const grad of [rep, m1]) {
        const res = await register(grad.token, otherTerm.term);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('STUDENT_GRADUATED');
      }
      const fresh = await student();
      const group = await register(fresh.token, otherTerm.term, {
        memberStudentIds: [m1.id],
      });
      expect(group.body.code).toBe('STUDENT_GRADUATED');

      const offTerm = await newTerm(uniA);
      await publish(offTerm, [TOPIC_OFF]);
      const direct = await call('post', '/projects', adminA.token, {
        termId: offTerm,
        title: 'D',
        studentIds: [fresh.id, rep.id],
        supervisorIds: [lecturerA.id],
      });
      expect(direct.status).toBe(409);
      expect(direct.body.code).toBe('STUDENT_GRADUATED');

      // Rechecked at approval: a student who graduates while a group is pending.
      const pendingTerm = await termWithTopic();
      const [p1, p2] = [await student(), await student()];
      const reg = await register(p1.token, pendingTerm.term, {
        memberStudentIds: [p2.id],
      });
      await respond(p2.token, reg.body.id, 'CONFIRM');
      const other = await approvedGroup(
        (await termWithTopic()).term,
        [],
        await student(),
      );
      await sql.query(
        `INSERT INTO project_students (project_id, student_id, university_id, academic_term_id)
         SELECT id, $2, university_id, academic_term_id FROM projects WHERE id = $1`,
        [other, p2.id],
      );
      await complete(other);
      const late = await review(lecturerA.token, reg.body.id);
      expect(late.status).toBe(409);
      expect(late.body.code).toBe('STUDENT_GRADUATED');
    });

    it('rejects graduated students at the database level and keeps read-only access', async () => {
      const { term } = await termWithTopic();
      const s = await student();
      const projectId = await approvedGroup(term, [], s);
      await complete(projectId);

      const options = await call('get', '/registrations/options', s.token);
      expect(options.status).toBe(200);
      expect(options.body.graduated).toBe(true);

      const list = await call('get', '/projects', s.token);
      expect(list.status).toBe(200);
      expect(list.body.items.map((p: { id: string }) => p.id)).toContain(
        projectId,
      );
      const detail = await call('get', `/projects/${projectId}`, s.token);
      expect(detail.status).toBe(200);
      expect(detail.body.readOnly).toBe(true);
      expect((await call('get', '/registrations', s.token)).status).toBe(200);
      // Account operations keep working.
      const login = await call('get', '/auth/me', s.token);
      expect(login.status).toBe(200);

      const { rows } = await sql.query(
        `SELECT academic_term_id, university_id FROM projects WHERE id = $1`,
        [projectId],
      );
      await expect(
        sql.query(
          `INSERT INTO project_students (project_id, student_id, university_id, academic_term_id)
           SELECT p.id, $2, p.university_id, p.academic_term_id FROM projects p WHERE p.id = $1`,
          [projectId, s.id],
        ),
      ).rejects.toThrow();
      expect(rows).toHaveLength(1);
    });
  });
});
