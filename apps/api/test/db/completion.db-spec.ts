import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { WORKFLOW_COMPONENT_DEFINITION_SEEDS } from '../../src/database/seed/workflow-component-definitions.data.js';
import { ACTIVITY_CLOCK } from '../../src/projects/activity-context.js';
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

const progress = {
  key: 'PROGRESS_REPORTING',
  enabled: true,
  settings: { frequency: 'WEEKLY', dueDayOfWeek: 5, allowLateSubmission: true },
};
const documents = {
  key: 'FINAL_DOCUMENT_SUBMISSION',
  enabled: true,
  settings: { allowedFileTypes: ['PDF'], maxFileSizeMiB: 1 },
};
const topic = {
  key: 'TOPIC_REGISTRATION',
  enabled: true,
  settings: { lecturerApprovalRequired: true, requireLecturerPreference: true },
};
const completion = (
  requireStudentConfirmation: boolean,
  requireSupervisorConfirmation: boolean,
  requireEvaluationRecorded: boolean,
  enabled = true,
) => ({
  key: 'PROJECT_COMPLETION',
  enabled,
  settings: {
    requireStudentConfirmation,
    requireSupervisorConfirmation,
    requireEvaluationRecorded,
  },
});
const PDF = Buffer.from('%PDF-1.4 synthetic test document');
const EVALUATION = {
  defenseDate: '2026-12-20',
  result: 'Passed',
  comments: 'Synthetic evaluation',
};

describe('Milestone 7 evaluation and completion (disposable PostgreSQL)', () => {
  let db: TestDatabase;
  let sql: pg.Client;
  let env: ReturnType<typeof configureAuthEnvironment>;
  let app: TestApp;
  let storageDir: string;
  let adminA: Actor;
  let adminB: Actor;
  let lecturerA: Actor;
  let lecturerA2: Actor;
  let uniA: string;
  let counter = 0;
  let activityOffsetDays = 0;
  const previousStorage = process.env.DOCUMENT_STORAGE_DIR;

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
    universityId: string | null,
    name: string,
  ): Promise<Actor> => {
    const seeded = await seedUser(sql, {
      role,
      universityId,
      email: `${name}@cmp.test`,
    });
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email: seeded.email, password: seeded.password });
    expect(res.status).toBe(200);
    return { id: seeded.id, token: res.body.accessToken as string };
  };
  const student = () => actor('STUDENT', uniA, `student-${++counter}`);
  const newTerm = async (components: object[]) => {
    const { rows } = await sql.query<{ id: string }>(
      `INSERT INTO academic_terms (university_id, code, name, start_date, end_date, status, updated_at)
       VALUES ($1, $2, $2, '2026-09-01', '2027-01-15', 'ACTIVE'::term_status, now()) RETURNING id`,
      [uniA, `t-${++counter}`],
    );
    const term = rows[0].id;
    const draft = `/admin/terms/${term}/workflow/draft`;
    expect(
      (await call('put', draft, adminA.token, { components })).status,
    ).toBe(200);
    expect((await call('post', `${draft}/publish`, adminA.token)).status).toBe(
      200,
    );
    return term;
  };
  const newProject = async (
    components: object[],
    students: Actor[],
    supervisor = lecturerA,
  ) => {
    const termId = await newTerm(components);
    const res = await call('post', '/projects', adminA.token, {
      termId,
      title: `Project ${++counter}`,
      studentIds: students.map((s) => s.id),
      supervisorIds: [supervisor.id],
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const complete = (project: string, token = adminA.token) =>
    call('post', `/projects/${project}/complete`, token);
  const confirm = (project: string, token: string) =>
    call('post', `/projects/${project}/completion/confirm`, token);
  const evaluate = (project: string, token = adminA.token, body = EVALUATION) =>
    call('post', `/projects/${project}/evaluations`, token, body);
  const approveActivities = async (
    project: string,
    s: Actor,
    supervisor = lecturerA,
    afterReport?: () => Promise<void>,
  ) => {
    const report = await call(
      'post',
      `/projects/${project}/progress-reports`,
      s.token,
      { periodNumber: 1, content: 'Summary' },
    );
    expect(report.status).toBe(201);
    expect(
      (
        await call(
          'post',
          `/projects/${project}/progress-reports/${report.body.id}/review`,
          supervisor.token,
          { decision: 'APPROVE' },
        )
      ).status,
    ).toBe(200);
    await afterReport?.();
    const doc = await http()
      .post(`/api/v1/projects/${project}/documents?filename=thesis.pdf`)
      .set('Authorization', `Bearer ${s.token}`)
      .set('Content-Type', 'application/octet-stream')
      .send(PDF);
    expect(doc.status).toBe(201);
    expect(
      (
        await call(
          'post',
          `/projects/${project}/documents/${doc.body.id}/review`,
          supervisor.token,
          { decision: 'APPROVE' },
        )
      ).status,
    ).toBe(200);
    return doc.body.id as string;
  };

  beforeAll(async () => {
    db = await createAuthDatabase();
    env = configureAuthEnvironment(db);
    storageDir = mkdtempSync(join(tmpdir(), 'gpmp-cmp-'));
    process.env.DOCUMENT_STORAGE_DIR = storageDir;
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
    uniA = await seedUniversity(sql, { code: 'cmp-a' });
    const uniB = await seedUniversity(sql, { code: 'cmp-b' });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ACTIVITY_CLOCK)
      .useValue(() => new Date(Date.now() + activityOffsetDays * 86_400_000))
      .compile();
    app = moduleRef.createNestApplication<TestApp>();
    configureApp(app);
    await app.init();
    adminA = await actor('UNIVERSITY_ADMIN', uniA, 'admin-a');
    adminB = await actor('UNIVERSITY_ADMIN', uniB, 'admin-b');
    lecturerA = await actor('LECTURER', uniA, 'lecturer-a');
    lecturerA2 = await actor('LECTURER', uniA, 'lecturer-a2');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await sql?.end();
    env?.restore();
    await db?.drop();
    rmSync(storageDir, { recursive: true, force: true });
    if (previousStorage === undefined) {
      delete process.env.DOCUMENT_STORAGE_DIR;
    } else {
      process.env.DOCUMENT_STORAGE_DIR = previousStorage;
    }
  });

  it('runs the full group demonstration and isolates notifications by recipient and tenant', async () => {
    const platform = await actor('PLATFORM_ADMIN', null, 'demo-platform');
    const initialPassword = 'Demo temporary password only';
    const newPassword = 'Demo replacement password only';
    const login = async (email: string, password: string) => {
      const res = await call('post', '/auth/login', null, { email, password });
      expect(res.status).toBe(200);
      return res.body.accessToken as string;
    };
    const activate = async (email: string) => {
      const token = await login(email, initialPassword);
      await call('post', '/auth/change-password', token, {
        currentPassword: initialPassword,
        newPassword,
      }).expect(204);
      return login(email, newPassword);
    };

    const adminEmail = 'admin@demo.cmp.test';
    await call('post', '/platform/universities', platform.token, {
      code: 'm8-demo',
      name: 'Demonstration University',
      admin: { email: adminEmail, fullName: 'Demo Admin', initialPassword },
    }).expect(201);
    const admin = await activate(adminEmail);
    const provision = async (name: string, role: 'LECTURER' | 'STUDENT') => {
      const email = `${name}@demo.cmp.test`;
      const res = await call('post', '/admin/users', admin, {
        role,
        email,
        fullName: name,
        initialPassword,
      }).expect(201);
      return { id: res.body.id as string, token: await activate(email) };
    };
    const supervisor = await provision('supervisor', 'LECTURER');
    const representative = await provision('representative', 'STUDENT');
    const member = await provision('member', 'STUDENT');
    const inbox = (token: string | null, query = '') =>
      call('get', `/notifications${query}`, token);
    await inbox(null).expect(401);
    await inbox(platform.token).expect(403);
    await inbox(member.token, '?page=0').expect(400);

    const publishTerm = async (code: string, components: object[]) => {
      const term = await call('post', '/admin/terms', admin, {
        code,
        name: code,
        startDate: '2026-09-01',
        endDate: '2027-01-15',
        status: 'ACTIVE',
      }).expect(201);
      const path = `/admin/terms/${term.body.id}/workflow/draft`;
      await call('put', path, admin, { components }).expect(200);
      await call('post', `${path}/publish`, admin).expect(200);
      return term.body.id as string;
    };
    const termId = await publishTerm('group-demo', [
      topic,
      progress,
      documents,
      completion(true, true, true),
    ]);
    const registration = {
      termId,
      title: 'Demo group project',
      description: 'Demonstration topic',
      preferredLecturerId: supervisor.id,
    };
    const pending = await call('post', '/registrations', representative.token, {
      ...registration,
      memberStudentIds: [member.id],
    }).expect(201);
    const registrationPath = `/registrations/${pending.body.id}`;
    const review = `${registrationPath}/review`;
    await call('post', review, supervisor.token, {
      decision: 'APPROVE',
    }).expect(409);
    const invite = await inbox(member.token)
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(invite.body.items).toEqual([
      expect.objectContaining({
        subject: registration.title,
        message: 'You were invited to join a topic registration.',
        readAt: null,
      }),
    ]);
    expect((await inbox(adminB.token).expect(200)).body.total).toBe(0);
    const read = `/notifications/${invite.body.items[0].id}/read`;
    await call('post', read, representative.token).expect(404);
    await call('post', read, adminB.token).expect(404);
    await call('post', read, member.token).expect(204);
    const readAt = (await inbox(member.token)).body.items[0].readAt;
    expect(readAt).toEqual(expect.any(String));
    await call('post', read, member.token).expect(204);
    expect((await inbox(member.token)).body.items[0].readAt).toBe(readAt);

    await call('post', `${registrationPath}/respond`, member.token, {
      decision: 'CONFIRM',
    }).expect(200);
    const approved = await call('post', review, supervisor.token, {
      decision: 'APPROVE',
    }).expect(200);
    const project = approved.body.projectId as string;
    const documentId = await approveActivities(
      project,
      representative,
      supervisor,
    );
    await evaluate(project, admin).expect(201);
    for (const participant of [representative, member, supervisor]) {
      await confirm(project, participant.token).expect(200);
    }
    await complete(project, admin).expect(200);
    const history = await call(
      'get',
      `/projects/${project}/completion`,
      member.token,
    ).expect(200);
    expect(history.body).toMatchObject({
      projectStatus: 'COMPLETED',
      graduated: true,
      readOnly: true,
    });
    const download = `/projects/${project}/documents/${documentId}/download`;
    await call('get', download, member.token).expect(200);
    await call('get', download, adminB.token).expect(404);

    const nextTerm = await publishTerm('next-demo', [topic]);
    const blocked = await call('post', '/registrations', member.token, {
      ...registration,
      termId: nextTerm,
    }).expect(409);
    expect(blocked.body.code).toBe('STUDENT_GRADUATED');
    const messages = (await inbox(member.token).expect(200)).body.items.map(
      (item: { message: string }) => item.message,
    );
    expect(messages).toHaveLength(5);
    expect(messages).toEqual(
      expect.arrayContaining([
        'You were invited to join a topic registration.',
        'Topic registration approved and project created.',
        'Progress report approved.',
        'Final document approved.',
        'Project completed.',
      ]),
    );
    expect(
      (await inbox(member.token, '?page=2').expect(200)).body.items,
    ).toEqual([]);
  });

  it('allows eligible completion when database round trips exceed the default transaction timeout', async () => {
    const project = await newProject(
      [completion(false, false, false)],
      [await student()],
    );
    // Delay two separate statements. Each stays under the API's statement
    // timeout while their combined time exceeds the Prisma transaction default.
    await sql.query(`
      CREATE FUNCTION delay_completion_statement() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(2.6); RETURN NULL; END; $$;
      CREATE TRIGGER delay_completion_update AFTER UPDATE ON projects
      FOR EACH STATEMENT EXECUTE FUNCTION delay_completion_statement();
      CREATE TRIGGER delay_completion_notifications AFTER INSERT ON notifications
      FOR EACH STATEMENT EXECUTE FUNCTION delay_completion_statement();
    `);
    try {
      const result = await complete(project);
      expect(result.status).toBe(200);
      expect(result.body.projectStatus).toBe('COMPLETED');
    } finally {
      await sql.query(`
        DROP TRIGGER delay_completion_notifications ON notifications;
        DROP TRIGGER delay_completion_update ON projects;
        DROP FUNCTION delay_completion_statement();
      `);
    }
  });

  it('blocks completion until every snapshot requirement is met, then completes', async () => {
    const s = await student();
    const project = await newProject(
      [progress, documents, completion(true, true, true)],
      [s],
    );

    const blocked = await complete(project);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('COMPLETION_REQUIREMENTS_NOT_MET');

    const assertBlocked = async (
      reason: string,
      evaluationBlocked: boolean,
    ) => {
      for (const token of [s.token, lecturerA.token]) {
        const view = await call(
          'get',
          `/projects/${project}/completion`,
          token,
        );
        expect(view.body).toMatchObject({
          canConfirm: false,
          confirmationBlockedReason: expect.stringContaining(reason),
        });
        expect((await confirm(project, token)).body.code).toBe(
          'COMPLETION_REQUIREMENTS_NOT_MET',
        );
      }
      if (evaluationBlocked) {
        expect((await evaluate(project)).body.code).toBe(
          'COMPLETION_REQUIREMENTS_NOT_MET',
        );
      }
    };
    await assertBlocked('No progress report', true);
    await approveActivities(project, s, lecturerA, () =>
      assertBlocked('No final document', true),
    );
    await assertBlocked('No official evaluation', false);
    expect((await complete(project)).body.code).toBe(
      'COMPLETION_REQUIREMENTS_NOT_MET',
    );

    // Evaluation: admin only, versions are append-only.
    expect((await evaluate(project, lecturerA.token)).status).toBe(403);
    expect((await evaluate(project, s.token)).status).toBe(403);
    expect((await evaluate(project, adminB.token)).status).toBe(404);
    expect(
      (await evaluate(project, adminA.token, { ...EVALUATION, result: '' }))
        .status,
    ).toBe(400);
    expect((await evaluate(project)).status).toBe(201);
    const corrected = await evaluate(project, adminA.token, {
      ...EVALUATION,
      result: 'Passed with distinction',
    });
    expect(corrected.body.evaluation.versionNumber).toBe(2);
    expect(corrected.body.evaluationHistory).toHaveLength(2);

    // Confirmations: only project members, once each.
    expect((await confirm(project, lecturerA2.token)).status).toBe(404);
    expect((await confirm(project, adminA.token)).status).toBe(403);
    expect((await confirm(project, s.token)).status).toBe(200);
    expect((await confirm(project, s.token)).body.code).toBe(
      'CONFIRMATION_ALREADY_RECORDED',
    );
    expect((await complete(project)).body.code).toBe(
      'COMPLETION_REQUIREMENTS_NOT_MET',
    );
    expect((await confirm(project, lecturerA.token)).status).toBe(200);

    // Students and lecturers cannot complete; another university cannot see it.
    expect((await complete(project, s.token)).status).toBe(403);
    expect((await complete(project, adminB.token)).status).toBe(404);
    const done = await complete(project);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      projectStatus: 'COMPLETED',
      readOnly: true,
      canComplete: false,
    });

    // Read-only afterwards, with the history still readable by the student.
    expect((await evaluate(project)).body.code).toBe('PROJECT_READ_ONLY');
    expect((await complete(project)).body.code).toBe('PROJECT_READ_ONLY');
    const view = await call('get', `/projects/${project}/completion`, s.token);
    expect(view.status).toBe(200);
    expect(view.body.evaluationHistory).toHaveLength(2);

    const audit = await sql.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY created_at`,
      [project],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        'PROJECT_EVALUATION_RECORDED',
        'PROJECT_COMPLETED',
      ]),
    );
    // The completed status cannot be reverted, even by direct SQL.
    await expect(
      sql.query(`UPDATE projects SET status = 'IN_PROGRESS' WHERE id = $1`, [
        project,
      ]),
    ).rejects.toThrow();
  });

  it('rolls back a failed confirmation and records it once under hosted-style latency', async () => {
    const participant = await student();
    const project = await newProject(
      [completion(true, true, false)],
      [participant],
    );
    const records = async () =>
      (
        await sql.query(
          `SELECT
          (SELECT count(*)::int FROM project_completion_confirmations WHERE project_id = $1::uuid) AS confirmations,
          (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1::uuid AND action = 'PROJECT_COMPLETION_CONFIRMED') AS audit,
          (SELECT count(*)::int FROM notifications) AS notices`,
          [project],
        )
      ).rows[0] as { confirmations: number; audit: number; notices: number };
    const before = await records();
    await sql.query(`
      CREATE FUNCTION reject_confirmation_audit() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Injected late audit failure'; END; $$;
      CREATE TRIGGER reject_confirmation_audit AFTER INSERT ON audit_logs
      FOR EACH STATEMENT EXECUTE FUNCTION reject_confirmation_audit();
    `);
    try {
      expect((await confirm(project, participant.token)).status).toBe(500);
      expect(await records()).toEqual(before);
    } finally {
      await sql.query(`
        DROP TRIGGER reject_confirmation_audit ON audit_logs;
        DROP FUNCTION reject_confirmation_audit();
      `);
    }
    await sql.query(`
      CREATE FUNCTION delay_confirmation_statement() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(2.6); RETURN NULL; END; $$;
      CREATE TRIGGER delay_confirmation_insert AFTER INSERT ON project_completion_confirmations
      FOR EACH STATEMENT EXECUTE FUNCTION delay_confirmation_statement();
      CREATE TRIGGER delay_confirmation_audit AFTER INSERT ON audit_logs
      FOR EACH STATEMENT EXECUTE FUNCTION delay_confirmation_statement();
    `);
    try {
      const completeConfirmation = await confirm(project, participant.token);
      expect(completeConfirmation.status).toBe(200);
      expect(completeConfirmation.body.confirmations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            userId: participant.id,
            confirmedAt: expect.any(String),
          }),
          expect.objectContaining({ userId: lecturerA.id, confirmedAt: null }),
        ]),
      );
      const duplicate = await confirm(project, participant.token);
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.code).toBe('CONFIRMATION_ALREADY_RECORDED');
      expect(await records()).toEqual({
        confirmations: before.confirmations + 1,
        audit: before.audit + 1,
        notices: before.notices,
      });
    } finally {
      await sql.query(`
        DROP TRIGGER delay_confirmation_audit ON audit_logs;
        DROP TRIGGER delay_confirmation_insert ON project_completion_confirmations;
        DROP FUNCTION delay_confirmation_statement();
      `);
    }
  });

  it('applies only what the project snapshot requires', async () => {
    const s = await student();
    const bare = await newProject([completion(false, false, false)], [s]);
    expect((await confirm(bare, s.token)).body.code).toBe(
      'CONFIRMATION_NOT_REQUIRED',
    );
    expect((await complete(bare)).status).toBe(200);

    const s2 = await student();
    const disabled = await newProject(
      [completion(true, true, true, false)],
      [s2],
    );
    expect((await complete(disabled)).status).toBe(200);

    const s4 = await student();
    const optional = await newProject([completion(true, true, false)], [s4]);
    expect((await confirm(optional, lecturerA.token)).status).toBe(200);
    expect((await confirm(optional, s4.token)).status).toBe(200);
    expect((await complete(optional)).status).toBe(200);

    // Reports enabled: at least one approved report is needed.
    const s3 = await student();
    const reports = await newProject(
      [progress, completion(false, false, false)],
      [s3],
    );
    expect((await complete(reports)).body.code).toBe(
      'COMPLETION_REQUIREMENTS_NOT_MET',
    );
  });

  it('completes before term end with one approved report and other periods missed', async () => {
    const s = await student();
    const project = await newProject(
      [
        {
          ...progress,
          settings: { ...progress.settings, allowLateSubmission: false },
        },
        documents,
        completion(false, false, false),
      ],
      [s],
    );
    await approveActivities(project, s);
    activityOffsetDays = 21;
    try {
      const reports = await call(
        'get',
        `/projects/${project}/progress-reports`,
        s.token,
      );
      expect(reports.body.periods).toContainEqual(
        expect.objectContaining({ state: 'MISSED', report: null }),
      );
      const result = await complete(project);
      expect(result.status).toBe(200);
      const { rows } = await sql.query<{ before_end: boolean }>(
        `SELECT (p.completed_at AT TIME ZONE INTERVAL '+07:00')::date < t.end_date AS before_end
          FROM projects p JOIN academic_terms t ON t.id = p.academic_term_id WHERE p.id = $1`,
        [project],
      );
      expect(rows[0].before_end).toBe(true);
    } finally {
      activityOffsetDays = 0;
    }
  });

  it('refuses cancelled projects and restricts roles', async () => {
    const s = await student();
    const project = await newProject([completion(false, false, false)], [s]);
    expect(
      (
        await call('post', `/projects/${project}/cancel`, adminA.token, {
          reason: 'Test cancellation',
        })
      ).status,
    ).toBe(200);
    expect((await complete(project)).body.code).toBe('PROJECT_READ_ONLY');
    expect((await evaluate(project)).body.code).toBe('PROJECT_READ_ONLY');
    expect((await complete(project, lecturerA.token)).status).toBe(403);
  });

  it('keeps legacy conflicting memberships readable after group graduation', async () => {
    const [m1, m2, other] = [await student(), await student(), await student()];

    const topicTerm = await newTerm([topic]);
    const registration = {
      termId: topicTerm,
      title: 'Group topic',
      description: 'Proposed description',
      preferredLecturerId: lecturerA.id,
    };
    const submit = (s: Actor, memberStudentIds: string[] = []) =>
      call('post', '/registrations', s.token, {
        ...registration,
        memberStudentIds,
      });
    const invited = await submit(other, [m1.id, m2.id]);
    expect(invited.status).toBe(201);
    const requestPath = `/registrations/${invited.body.id}`;
    const approvalTerm = await newTerm([topic]);
    const approvalRepresentative = await student();
    const pendingApproval = await call(
      'post',
      '/registrations',
      approvalRepresentative.token,
      {
        ...registration,
        termId: approvalTerm,
        memberStudentIds: [m1.id],
      },
    );
    expect(pendingApproval.status).toBe(201);
    const approvalPath = `/registrations/${pendingApproval.body.id}`;

    const revisionTerm = await newTerm([topic]);
    const draft = await call('post', '/registrations', m1.token, {
      ...registration,
      termId: revisionTerm,
    });
    expect(draft.status).toBe(201);
    const draftPath = `/registrations/${draft.body.id}`;
    expect(
      (
        await call('post', `${draftPath}/review`, lecturerA.token, {
          decision: 'REQUEST_REVISION',
          comment: 'Please refine',
        })
      ).status,
    ).toBe(200);

    const group = await newProject(
      [completion(false, false, false)],
      [await student()],
    );
    const active = await newProject(
      [progress, documents, completion(true, false, false)],
      [await student()],
    );
    // Explicitly recreate memberships admitted by the old per-term policy.
    await sql.query(
      `INSERT INTO project_students (project_id, student_id, university_id, academic_term_id)
      SELECT p.id, students.id, p.university_id, p.academic_term_id
      FROM projects p CROSS JOIN unnest($2::uuid[]) AS students(id) WHERE p.id = ANY($1::uuid[])`,
      [
        [group, active],
        [m1.id, m2.id],
      ],
    );
    await sql.query(
      `UPDATE registration_members SET status = 'CONFIRMED', responded_at = now()
      WHERE request_id = $1 AND student_id = $2`,
      [pendingApproval.body.id, m1.id],
    );
    await approveActivities(active, m1);
    expect((await evaluate(active)).status).toBe(201);
    expect((await complete(group)).status).toBe(200);

    const nextTopic = await newTerm([topic]);
    const nextDirect = await newTerm([progress]);
    const expectGraduated = async (response: ReturnType<typeof call>) => {
      const res = await response;
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('STUDENT_GRADUATED');
    };
    for (const grad of [m1, m2]) {
      await expectGraduated(
        call('post', '/projects', adminA.token, {
          termId: nextDirect,
          title: 'Second project',
          studentIds: [other.id, grad.id],
          supervisorIds: [lecturerA.id],
        }),
      );
      await expectGraduated(
        call('post', '/registrations', grad.token, {
          ...registration,
          termId: nextTopic,
        }),
      );
      await expectGraduated(
        call('post', `/projects/${active}/progress-reports`, grad.token, {
          periodNumber: 1,
          content: 'Another submission',
        }),
      );
      await expectGraduated(
        http()
          .post(`/api/v1/projects/${active}/documents?filename=thesis.pdf`)
          .set('Authorization', `Bearer ${grad.token}`)
          .set('Content-Type', 'application/octet-stream')
          .send(PDF),
      );
      await expectGraduated(confirm(active, grad.token));

      expect((await call('get', '/auth/me', grad.token)).status).toBe(200);
      expect(
        (await call('get', `/projects/${group}`, grad.token)).body.status,
      ).toBe('COMPLETED');
      expect(
        (await call('get', `/projects/${active}`, grad.token)).body.status,
      ).toBe('IN_PROGRESS');
      expect(
        (await call('get', `/projects/${active}/completion`, grad.token)).body,
      ).toMatchObject({
        graduated: true,
        canConfirm: false,
        evaluation: { result: EVALUATION.result },
      });
      expect(
        (await call('get', `/projects/${active}/progress-reports`, grad.token))
          .body,
      ).toMatchObject({
        readOnly: true,
        periods: expect.arrayContaining([
          expect.objectContaining({ number: 1, canSubmit: false }),
        ]),
      });
      const doc = await call(
        'get',
        `/projects/${active}/documents`,
        grad.token,
      );
      expect(doc.body).toMatchObject({
        readOnly: true,
        canUpload: false,
        documents: [expect.any(Object)],
      });
      expect(
        (
          await call(
            'get',
            `/projects/${active}/documents/${doc.body.documents[0].id}/download`,
            grad.token,
          )
        ).status,
      ).toBe(200);
    }
    expect((await call('get', requestPath, m2.token)).body.canRespond).toBe(
      false,
    );
    for (const decision of ['CONFIRM', 'DECLINE']) {
      await expectGraduated(
        call('post', `${requestPath}/respond`, m2.token, { decision }),
      );
    }
    expect((await call('get', draftPath, m1.token)).body.canWithdraw).toBe(
      false,
    );
    await expectGraduated(
      call('post', `${draftPath}/resubmit`, m1.token, {
        title: 'Refined',
        description: 'Refined description',
      }),
    );
    await expectGraduated(call('post', `${draftPath}/withdraw`, m1.token, {}));

    // Staff approval must recheck a previously confirmed member who subsequently graduated.
    await expectGraduated(
      call('post', `${approvalPath}/review`, lecturerA.token, {
        decision: 'APPROVE',
      }),
    );
    await expectGraduated(
      call('post', '/registrations', other.token, {
        ...registration,
        termId: nextTopic,
        memberStudentIds: [m1.id],
      }),
    );
  });
});
