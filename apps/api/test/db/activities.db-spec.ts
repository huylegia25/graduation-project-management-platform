import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type pg from 'pg';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { DatabaseService } from '../../src/database/database.service.js';
import { ACTIVITY_CLOCK } from '../../src/projects/activity-context.js';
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

const DAY = 86_400_000;
const progress = (
  frequency: 'WEEKLY' | 'BIWEEKLY',
  allowLateSubmission = false,
) => ({
  key: 'PROGRESS_REPORTING',
  enabled: true,
  settings: { frequency, dueDayOfWeek: 5, allowLateSubmission },
});
const documents = (allowedFileTypes: string[], maxFileSizeMiB = 1) => ({
  key: 'FINAL_DOCUMENT_SUBMISSION',
  enabled: true,
  settings: { allowedFileTypes, maxFileSizeMiB },
});
const PDF = Buffer.from('%PDF-1.4 synthetic test document');
const DOCX = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('synthetic'),
]);

describe('Milestone 6 progress reports and final documents (disposable PostgreSQL)', () => {
  let db: TestDatabase;
  let sql: pg.Client;
  let env: ReturnType<typeof configureAuthEnvironment>;
  let app: TestApp;
  let storageDir: string;
  let uniA: string;
  let uniB: string;
  let adminA: Actor;
  let adminB: Actor;
  let lecturerA: Actor;
  let lecturerA2: Actor;
  let lecturerB: Actor;
  let studentB: Actor;
  let counter = 0;
  let offsetDays = 0;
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
  const upload = (
    token: string,
    project: string,
    data: Buffer,
    filename: string,
  ) =>
    http()
      .post(
        `/api/v1/projects/${project}/documents?filename=${encodeURIComponent(filename)}`,
      )
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/octet-stream')
      .send(data);
  const actor = async (
    role: SeedRole,
    universityId: string,
    name: string,
  ): Promise<Actor> => {
    const seeded = await seedUser(sql, {
      role,
      universityId,
      email: `${name}@act.test`,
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
    const code = `t-${++counter}`;
    const { rows } = await sql.query<{ id: string }>(
      `INSERT INTO academic_terms (university_id, code, name, start_date, end_date, status, updated_at)
       VALUES ($1, $2, $2, '2026-09-01', '2027-01-15', 'ACTIVE'::term_status, now()) RETURNING id`,
      [universityId, code],
    );
    return rows[0].id;
  };
  const publish = async (token: string, term: string, components: object[]) => {
    const draft = `/admin/terms/${term}/workflow/draft`;
    expect((await call('put', draft, token, { components })).status).toBe(200);
    expect((await call('post', `${draft}/publish`, token)).status).toBe(200);
  };
  /** Publishes the components, then creates a project through the administrator flow. */
  const newProject = async (
    components: object[],
    students: Actor[],
    supervisor = lecturerA,
  ): Promise<string> => {
    const term = await newTerm(uniA);
    await publish(adminA.token, term, components);
    const res = await call('post', '/projects', adminA.token, {
      termId: term,
      title: `Project ${++counter}`,
      studentIds: students.map((s) => s.id),
      supervisorIds: [supervisor.id],
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const submit = (token: string, project: string, periodNumber: number) =>
    call('post', `/projects/${project}/progress-reports`, token, {
      periodNumber,
      content: 'Weekly work summary',
    });
  const setStatus = async (project: string, status: string) => {
    if (status === 'CANCELLED') {
      const res = await call(
        'post',
        `/projects/${project}/cancel`,
        adminA.token,
        {
          reason: 'Test cancellation',
        },
      );
      expect(res.status).toBe(200);
      return;
    }
    await sql.query(`UPDATE projects SET status = 'COMPLETED' WHERE id = $1`, [
      project,
    ]);
  };

  beforeAll(async () => {
    db = await createAuthDatabase();
    env = configureAuthEnvironment(db);
    storageDir = mkdtempSync(join(tmpdir(), 'gpmp-docs-'));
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
    uniA = await seedUniversity(sql, { code: 'act-a' });
    uniB = await seedUniversity(sql, { code: 'act-b' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ACTIVITY_CLOCK)
      .useValue(() => new Date(Date.now() + offsetDays * DAY))
      .compile();
    app = moduleRef.createNestApplication<TestApp>();
    configureApp(app);
    await app.init();
    adminA = await actor('UNIVERSITY_ADMIN', uniA, 'admin-a');
    adminB = await actor('UNIVERSITY_ADMIN', uniB, 'admin-b');
    lecturerA = await actor('LECTURER', uniA, 'lecturer-a');
    lecturerA2 = await actor('LECTURER', uniA, 'lecturer-a2');
    lecturerB = await actor('LECTURER', uniB, 'lecturer-b');
    studentB = await student(uniB);
  }, 120_000);

  afterEach(() => {
    offsetDays = 0;
  });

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

  describe('progress reports', () => {
    it('runs submit -> revision -> resubmit -> approve with preserved history', async () => {
      const s = await student();
      const project = await newProject([progress('WEEKLY')], [s]);
      const list = await call(
        'get',
        `/projects/${project}/progress-reports`,
        s.token,
      );
      expect(list.status).toBe(200);
      expect(list.body.rules.frequency).toBe('WEEKLY');
      expect(list.body.periods[0]).toMatchObject({
        number: 1,
        state: 'OPEN',
        canSubmit: true,
      });

      const first = await submit(s.token, project, 1);
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({
        status: 'SUBMITTED',
        currentVersion: 1,
      });
      expect((await submit(s.token, project, 1)).body.code).toBe(
        'REPORT_NOT_REVISABLE',
      );
      // The student cannot review; an unrelated lecturer cannot see the project.
      const url = `/projects/${project}/progress-reports/${first.body.id}/review`;
      expect(
        (await call('post', url, s.token, { decision: 'APPROVE' })).status,
      ).toBe(403);
      expect(
        (await call('post', url, lecturerA2.token, { decision: 'APPROVE' }))
          .status,
      ).toBe(404);
      // Feedback is required for a revision request.
      expect(
        (
          await call('post', url, lecturerA.token, {
            decision: 'REQUEST_REVISION',
          })
        ).status,
      ).toBe(400);
      const revised = await call('post', url, lecturerA.token, {
        decision: 'REQUEST_REVISION',
        feedback: 'Add the results section',
      });
      expect(revised.body.status).toBe('REVISION_REQUESTED');
      expect((await submit(s.token, project, 1)).body.currentVersion).toBe(2);
      const approved = await call('post', url, lecturerA.token, {
        decision: 'APPROVE',
      });
      expect(approved.body.status).toBe('APPROVED');
      expect(approved.body.versions).toHaveLength(2);
      expect(approved.body.versions[0].review.feedback).toBe(
        'Add the results section',
      );
      expect(
        (await call('post', url, lecturerA.token, { decision: 'APPROVE' })).body
          .code,
      ).toBe('SUBMISSION_NOT_REVIEWABLE');
    });

    it('enforces the snapshot schedule: future, late and biweekly periods', async () => {
      const s = await student();
      const project = await newProject([progress('BIWEEKLY')], [s]);
      expect((await submit(s.token, project, 2)).body.code).toBe(
        'REPORT_PERIOD_NOT_AVAILABLE',
      );
      offsetDays = 7; // still period 1 for a biweekly schedule
      const list = await call(
        'get',
        `/projects/${project}/progress-reports`,
        s.token,
      );
      expect(list.body.periods).toHaveLength(1);
      offsetDays = 15;
      const next = await call(
        'get',
        `/projects/${project}/progress-reports`,
        s.token,
      );
      expect(
        next.body.periods.map((p: { number: number }) => p.number),
      ).toEqual([2, 1]);
      expect(next.body.periods[1].state).toBe('MISSED');
      // Period 1 is closed (late submissions are not allowed) while period 2 is open.
      expect((await submit(s.token, project, 1)).body.code).toBe(
        'REPORT_PERIOD_CLOSED',
      );
      expect((await submit(s.token, project, 2)).status).toBe(201);
      offsetDays = 0;
    });

    it('flags late first submissions when the snapshot allows them', async () => {
      const s = await student();
      const project = await newProject([progress('WEEKLY', true)], [s]);
      offsetDays = 15;
      const late = await submit(s.token, project, 1);
      expect(late.status).toBe(201);
      expect(late.body.versions[0].isLate).toBe(true);
      offsetDays = 0;
    });

    it('uses the immutable snapshot, not a later published configuration', async () => {
      const s = await student();
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [progress('WEEKLY')]);
      const created = await call('post', '/projects', adminA.token, {
        termId: term,
        title: 'Pinned',
        studentIds: [s.id],
        supervisorIds: [lecturerA.id],
      });
      await publish(adminA.token, term, [progress('BIWEEKLY')]);
      const list = await call(
        'get',
        `/projects/${created.body.id}/progress-reports`,
        s.token,
      );
      expect(list.body.rules.frequency).toBe('WEEKLY');
    });

    it('rejects every progress operation when the component is disabled in the snapshot', async () => {
      const s = await student();
      const project = await newProject([documents(['PDF'])], [s]);
      const list = await call(
        'get',
        `/projects/${project}/progress-reports`,
        s.token,
      );
      expect(list.status).toBe(409);
      expect(list.body.code).toBe('COMPONENT_DISABLED');
      expect((await submit(s.token, project, 1)).body.code).toBe(
        'COMPONENT_DISABLED',
      );
    });

    it('serializes two student submissions and keeps both submitters in group history', async () => {
      const [one, two] = [await student(), await student()];
      const project = await newProject(
        [progress('WEEKLY'), documents(['PDF'])],
        [one, two],
      );
      const reports = await Promise.all([
        submit(one.token, project, 1),
        submit(two.token, project, 1),
      ]);
      expect(reports.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      const reportWon = reports[0].status === 201 ? one : two;
      const reportLost = reportWon === one ? two : one;
      const report = reports.find((r) => r.status === 201)!.body;
      expect(report.versions[0].submittedBy.id).toBe(reportWon.id);
      await call(
        'post',
        `/projects/${project}/progress-reports/${report.id}/review`,
        lecturerA.token,
        {
          decision: 'REQUEST_REVISION',
          feedback: 'Add the missing details',
        },
      ).expect(200);
      offsetDays = 10;
      const revised = await submit(reportLost.token, project, 1);
      expect(revised.status).toBe(201);
      expect(
        revised.body.versions.map(
          (v: { submittedBy: { id: string } }) => v.submittedBy.id,
        ),
      ).toEqual([reportWon.id, reportLost.id]);
      expect(revised.body.versions[1].isLate).toBe(false);
      offsetDays = 0;

      const uploads = await Promise.all([
        upload(one.token, project, PDF, 'one.pdf'),
        upload(two.token, project, PDF, 'two.pdf'),
      ]);
      expect(uploads.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      const uploadWon = uploads[0].status === 201 ? one : two;
      const uploadLost = uploadWon === one ? two : one;
      const uploaded = uploads.find((r) => r.status === 201)!.body;
      expect(uploaded.uploadedBy.id).toBe(uploadWon.id);
      await call(
        'post',
        `/projects/${project}/documents/${uploaded.id}/review`,
        lecturerA.token,
        {
          decision: 'REQUEST_REVISION',
          feedback: 'Add the missing references',
        },
      ).expect(200);
      await upload(uploadLost.token, project, PDF, 'revision.pdf').expect(201);
      const history = await call(
        'get',
        `/projects/${project}/documents`,
        uploadWon.token,
      ).expect(200);
      expect(
        history.body.documents.map(
          (doc: { uploadedBy: { id: string } }) => doc.uploadedBy.id,
        ),
      ).toEqual([uploadLost.id, uploadWon.id]);
    });

    it('supports group members and denies outsiders and other tenants', async () => {
      const s1 = await student();
      const s2 = await student();
      const outsider = await student();
      const project = await newProject([progress('WEEKLY')], [s1, s2]);
      const report = await submit(s2.token, project, 1);
      expect(report.status).toBe(201);
      expect(
        (await call('get', `/projects/${project}/progress-reports`, s1.token))
          .body.periods[0].report.id,
      ).toBe(report.body.id);

      for (const other of [outsider, studentB, lecturerA2, lecturerB, adminB]) {
        const res = await call(
          'get',
          `/projects/${project}/progress-reports`,
          other.token,
        );
        expect(res.status).toBe(404);
      }
      expect((await submit(outsider.token, project, 1)).status).toBe(404);
      expect(
        (
          await call(
            'get',
            `/projects/${project}/progress-reports`,
            adminA.token,
          )
        ).status,
      ).toBe(200);
      expect((await submit(adminA.token, project, 1)).status).toBe(403);
    });

    it('is read-only for cancelled and completed projects but keeps history readable', async () => {
      const s = await student();
      for (const status of ['CANCELLED', 'COMPLETED']) {
        const project = await newProject([progress('WEEKLY')], [s]);
        const report = await submit(s.token, project, 1);
        await setStatus(project, status);
        const res = await submit(s.token, project, 2);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('PROJECT_READ_ONLY');
        const review = await call(
          'post',
          `/projects/${project}/progress-reports/${report.body.id}/review`,
          lecturerA.token,
          { decision: 'APPROVE' },
        );
        expect(review.body.code).toBe('PROJECT_READ_ONLY');
        const list = await call(
          'get',
          `/projects/${project}/progress-reports`,
          s.token,
        );
        expect(list.body.readOnly).toBe(true);
        expect(list.body.periods[0].canSubmit).toBe(false);
      }
    });

    it('keeps report history append-only at the database level', async () => {
      const s = await student();
      const project = await newProject([progress('WEEKLY')], [s]);
      const report = await submit(s.token, project, 1);
      await expect(
        sql.query(`DELETE FROM progress_report_versions WHERE report_id = $1`, [
          report.body.id,
        ]),
      ).rejects.toThrow();
      await expect(
        sql.query(`DELETE FROM progress_reports WHERE id = $1`, [
          report.body.id,
        ]),
      ).rejects.toThrow();
    });
  });

  describe('final documents', () => {
    it('retains a committed document when the response read fails', async () => {
      const s = await student();
      const project = await newProject([documents(['PDF'])], [s]);
      const delegate = app.get(DatabaseService).getClient().projectDocument;
      const read = vi
        .spyOn(delegate, 'findUniqueOrThrow')
        .mockRejectedValueOnce(new Error('Injected response read failure'));
      try {
        await upload(s.token, project, PDF, 'retained.pdf').expect(500);
      } finally {
        read.mockRestore();
      }
      const list = await call(
        'get',
        `/projects/${project}/documents`,
        s.token,
      ).expect(200);
      expect(list.body.documents).toHaveLength(1);
      const id = list.body.documents[0].id as string;
      await call(
        'get',
        `/projects/${project}/documents/${id}/download`,
        s.token,
      ).expect(200);
    });
    it('runs upload -> revision -> new version -> approve and downloads the stored bytes', async () => {
      const s = await student();
      const project = await newProject([documents(['PDF', 'DOCX'])], [s]);
      const first = await upload(s.token, project, PDF, 'thesis.pdf');
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({
        versionNumber: 1,
        status: 'SUBMITTED',
      });
      expect(
        (await upload(s.token, project, PDF, 'thesis.pdf')).body.code,
      ).toBe('DOCUMENT_UPLOAD_NOT_ALLOWED');

      const download = await http()
        .get(`/api/v1/projects/${project}/documents/${first.body.id}/download`)
        .set('Authorization', `Bearer ${lecturerA.token}`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(download.status).toBe(200);
      expect(download.headers['content-disposition']).toContain('attachment');
      expect((download.body as Buffer).equals(PDF)).toBe(true);

      const url = `/projects/${project}/documents/${first.body.id}/review`;
      expect(
        (await call('post', url, lecturerA2.token, { decision: 'APPROVE' }))
          .status,
      ).toBe(404);
      expect(
        (
          await call('post', url, lecturerA.token, {
            decision: 'REQUEST_REVISION',
            feedback: 'Fix the references',
          })
        ).body.status,
      ).toBe('REVISION_REQUESTED');
      const second = await upload(s.token, project, DOCX, 'thesis-v2.docx');
      expect(second.body.versionNumber).toBe(2);
      expect(
        (
          await call(
            'post',
            `/projects/${project}/documents/${second.body.id}/review`,
            lecturerA.token,
            {
              decision: 'APPROVE',
            },
          )
        ).body.status,
      ).toBe('APPROVED');
      const list = await call('get', `/projects/${project}/documents`, s.token);
      expect(list.body.documents).toHaveLength(2);
      expect(list.body.documents[1].review.feedback).toBe('Fix the references');
      expect(list.body.canUpload).toBe(false);
    });

    it('validates type, size, content and content type using the snapshot settings', async () => {
      const s = await student();
      const project = await newProject([documents(['PDF'], 1)], [s]);
      expect((await upload(s.token, project, DOCX, 'a.docx')).status).toBe(415);
      expect((await upload(s.token, project, PDF, 'a.exe')).status).toBe(415);
      expect(
        (await upload(s.token, project, Buffer.from('not a pdf'), 'a.pdf'))
          .status,
      ).toBe(415);
      expect(
        (await upload(s.token, project, Buffer.alloc(0), 'a.pdf')).status,
      ).toBe(400);
      const big = Buffer.concat([PDF, Buffer.alloc(1024 * 1024)]);
      expect((await upload(s.token, project, big, 'big.pdf')).status).toBe(413);
      const json = await http()
        .post(`/api/v1/projects/${project}/documents?filename=a.pdf`)
        .set('Authorization', `Bearer ${s.token}`)
        .send({ a: 1 });
      expect(json.status).toBe(415);
      expect(
        (await call('get', `/projects/${project}/documents`, s.token)).body
          .documents,
      ).toHaveLength(0);
    });

    it('applies the environment upload limit below the snapshot limit without changing the snapshot', async () => {
      const s = await student();
      const project = await newProject([documents(['PDF'], 5)], [s]);
      process.env.DOCUMENT_MAX_UPLOAD_MIB = '1';
      try {
        const rules = (
          await call('get', `/projects/${project}/documents`, s.token)
        ).body.rules;
        expect(rules).toMatchObject({
          maxFileSizeMiB: 1,
          snapshotMaxFileSizeMiB: 5,
          environmentMaxFileSizeMiB: 1,
        });
        const big = Buffer.concat([PDF, Buffer.alloc(1024 * 1024 + 1)]);
        expect((await upload(s.token, project, big, 'big.pdf')).status).toBe(
          413,
        );
      } finally {
        delete process.env.DOCUMENT_MAX_UPLOAD_MIB;
      }
      const after = (
        await call('get', `/projects/${project}/documents`, s.token)
      ).body.rules;
      expect(after.maxFileSizeMiB).toBe(5);
    });

    it('denies disabled components, outsiders, other tenants and read-only projects', async () => {
      const s = await student();
      const off = await newProject([progress('WEEKLY')], [s]);
      expect((await upload(s.token, off, PDF, 'a.pdf')).body.code).toBe(
        'COMPONENT_DISABLED',
      );
      expect(
        (await call('get', `/projects/${off}/documents`, s.token)).status,
      ).toBe(409);
      await setStatus(off, 'CANCELLED');

      const outsider = await student();
      const project = await newProject([documents(['PDF'])], [s]);
      const doc = await upload(s.token, project, PDF, 'a.pdf');
      const download = `/projects/${project}/documents/${doc.body.id}/download`;
      for (const other of [outsider, studentB, lecturerA2, lecturerB, adminB]) {
        expect((await call('get', download, other.token)).status).toBe(404);
      }
      expect((await upload(outsider.token, project, PDF, 'b.pdf')).status).toBe(
        404,
      );
      expect((await call('get', download, adminA.token)).status).toBe(200);

      await setStatus(project, 'CANCELLED');
      const second = await newProject([documents(['PDF'])], [s]);
      await upload(s.token, second, PDF, 'a.pdf');
      await setStatus(second, 'CANCELLED');
      const list = await call('get', `/projects/${second}/documents`, s.token);
      expect(list.body).toMatchObject({ readOnly: true, canUpload: false });
      expect((await upload(s.token, second, PDF, 'c.pdf')).body.code).toBe(
        'PROJECT_READ_ONLY',
      );
      const third = await newProject([documents(['PDF'])], [s]);
      await setStatus(third, 'COMPLETED');
      expect((await upload(s.token, third, PDF, 'c.pdf')).body.code).toBe(
        'PROJECT_READ_ONLY',
      );
    });

    it('fails closed with 503 when private storage is not configured', async () => {
      delete process.env.DOCUMENT_STORAGE_DIR;
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      const other = moduleRef.createNestApplication<TestApp>();
      configureApp(other);
      await other.init();
      try {
        const s = await student();
        const project = await newProject([documents(['PDF'])], [s]);
        const res = await request(other.getHttpServer())
          .post(`/api/v1/projects/${project}/documents?filename=a.pdf`)
          .set('Authorization', `Bearer ${s.token}`)
          .set('Content-Type', 'application/octet-stream')
          .send(PDF);
        expect(res.status).toBe(503);
        expect(res.body.code).toBe('STORAGE_NOT_CONFIGURED');
      } finally {
        await other.close();
        process.env.DOCUMENT_STORAGE_DIR = storageDir;
      }
    });
  });

  describe('graduation eligibility is preserved', () => {
    it('keeps blocking a student of a COMPLETED project from joining another project', async () => {
      const s = await student();
      const project = await newProject([progress('WEEKLY')], [s]);
      await setStatus(project, 'COMPLETED');
      const term = await newTerm(uniA);
      await publish(adminA.token, term, [progress('WEEKLY')]);
      const res = await call('post', '/projects', adminA.token, {
        termId: term,
        title: 'Second',
        studentIds: [s.id],
        supervisorIds: [lecturerA.id],
      });
      expect(res.status).toBe(409);
    });
  });
});
