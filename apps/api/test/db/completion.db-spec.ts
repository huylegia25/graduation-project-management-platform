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
    universityId: string,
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
  const approveActivities = async (project: string, s: Actor) => {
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
          lecturerA.token,
          { decision: 'APPROVE' },
        )
      ).status,
    ).toBe(200);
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
          lecturerA.token,
          { decision: 'APPROVE' },
        )
      ).status,
    ).toBe(200);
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
    }).compile();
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

  it('blocks completion until every snapshot requirement is met, then completes', async () => {
    const s = await student();
    const project = await newProject(
      [progress, documents, completion(true, true, true)],
      [s],
    );

    const blocked = await complete(project);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('COMPLETION_REQUIREMENTS_NOT_MET');

    await approveActivities(project, s);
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

  it('turns every member of a completed group project into a graduated student', async () => {
    const [m1, m2, other] = [await student(), await student(), await student()];
    const group = await newProject([completion(false, false, false)], [m1, m2]);
    const active = await newProject(
      [progress, documents, completion(true, false, false)],
      [m1, m2],
    );
    await approveActivities(active, m1);
    expect((await evaluate(active)).status).toBe(201);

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
    expect(
      (
        await call('post', `${requestPath}/respond`, m1.token, {
          decision: 'CONFIRM',
        })
      ).status,
    ).toBe(200);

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

    const approvalTerm = await newTerm([topic]);
    const pendingApproval = await call('post', '/registrations', other.token, {
      ...registration,
      termId: approvalTerm,
      memberStudentIds: [m1.id],
    });
    expect(pendingApproval.status).toBe(201);
    const approvalPath = `/registrations/${pendingApproval.body.id}`;
    expect(
      (
        await call('post', `${approvalPath}/respond`, m1.token, {
          decision: 'CONFIRM',
        })
      ).status,
    ).toBe(200);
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
