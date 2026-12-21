import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import {
  configureAuthEnvironment,
  createAuthDatabase,
  seedUniversity,
  seedUser,
} from './auth-test-kit.js';
import type { TestDatabase } from './harness.js';

type TestApp = INestApplication<App>;

const STRONG = 'Plum-river-lantern-4821-sail';
const STRONGER = 'Cedar-orbit-violet-7730-moss';

describe('Milestone 3 administration (disposable PostgreSQL)', () => {
  let db: TestDatabase;
  let sql: pg.Client;
  let env: ReturnType<typeof configureAuthEnvironment>;
  let app: TestApp;
  let platform: { email: string; password: string; token: string };

  const http = () => request(app.getHttpServer());
  const login = (email: string, password: string) =>
    http().post('/api/v1/auth/login').send({ email, password });
  const tokenOf = async (email: string, password: string) => {
    const res = await login(email, password);
    expect(res.status).toBe(200);
    return res.body.accessToken as string;
  };
  const call = (
    method: 'get' | 'post' | 'patch',
    path: string,
    token: string,
    body?: object,
  ) => {
    const req = http()
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`);
    return body ? req.send(body) : req;
  };

  /** Creates a university through the API and returns a signed-in University Admin. */
  const newUniversity = async (code: string) => {
    const created = await call(
      'post',
      '/platform/universities',
      platform.token,
      {
        code,
        name: `University ${code}`,
        admin: {
          email: `admin@${code}.test`,
          fullName: `Admin ${code}`,
          initialPassword: STRONG,
        },
      },
    );
    expect(created.status).toBe(201);
    const email = `admin@${code}.test`;
    // The initial password is temporary: change it first, then sign in again.
    const temp = await tokenOf(email, STRONG);
    await call('post', '/auth/change-password', temp, {
      currentPassword: STRONG,
      newPassword: STRONGER,
    }).expect(204);
    return {
      id: created.body.university.id as string,
      adminId: created.body.admin.id as string,
      email,
      token: await tokenOf(email, STRONGER),
    };
  };

  beforeAll(async () => {
    db = await createAuthDatabase();
    env = configureAuthEnvironment(db);
    sql = await db.owner();
    const seeded = await seedUser(sql, { role: 'PLATFORM_ADMIN' });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<TestApp>();
    configureApp(app);
    await app.init();
    platform = {
      ...seeded,
      token: await tokenOf(seeded.email, seeded.password),
    };
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await sql.end();
    env.restore();
    await db.drop();
  });

  describe('platform: universities and University Admin provisioning', () => {
    it('creates a university with its first admin who must change the password', async () => {
      const created = await call(
        'post',
        '/platform/universities',
        platform.token,
        {
          code: '  UTE-Demo ',
          name: ' UTE Demo ',
          admin: {
            email: ' Admin@UTE-Demo.test ',
            fullName: 'Demo Admin',
            initialPassword: STRONG,
          },
        },
      );
      expect(created.status).toBe(201);
      expect(created.body.university).toMatchObject({
        code: 'ute-demo',
        name: 'UTE Demo',
        isActive: true,
      });
      expect(created.body.admin).toMatchObject({
        email: 'admin@ute-demo.test',
        role: 'UNIVERSITY_ADMIN',
        universityId: created.body.university.id,
        mustChangePassword: true,
      });
      expect(JSON.stringify(created.body)).not.toMatch(
        /passwordHash|initialPassword/,
      );

      const temp = await tokenOf('admin@ute-demo.test', STRONG);
      const blocked = await call('get', '/admin/users', temp);
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

      await call('post', '/auth/change-password', temp, {
        currentPassword: STRONG,
        newPassword: STRONGER,
      }).expect(204);
      const fresh = await tokenOf('admin@ute-demo.test', STRONGER);
      await call('get', '/admin/users', fresh).expect(200);
    });

    it('rejects duplicates, weak passwords, bad input and creates nothing on failure', async () => {
      const base = {
        code: 'dup-uni',
        name: 'Dup University',
        admin: {
          email: 'a@dup-uni.test',
          fullName: 'A',
          initialPassword: STRONG,
        },
      };
      await call('post', '/platform/universities', platform.token, base).expect(
        201,
      );
      await call('post', '/platform/universities', platform.token, {
        ...base,
        admin: { ...base.admin, email: 'other@dup-uni.test' },
      }).expect(409);
      // Same admin email, new code: the whole transaction rolls back.
      await call('post', '/platform/universities', platform.token, {
        ...base,
        code: 'dup-uni-2',
      }).expect(409);
      const rolledBack = await sql.query(
        `SELECT 1 FROM universities WHERE code = 'dup-uni-2'`,
      );
      expect(rolledBack.rowCount).toBe(0);

      const weak = await call(
        'post',
        '/platform/universities',
        platform.token,
        {
          ...base,
          code: 'weak-uni',
          admin: {
            ...base.admin,
            email: 'w@weak.test',
            initialPassword: 'short',
          },
        },
      );
      expect(weak.status).toBe(400);
      expect(weak.body.details).toEqual([
        { field: 'admin.initialPassword', rules: ['minLength'] },
      ]);
      await call('post', '/platform/universities', platform.token, {
        ...base,
        code: 'Bad Code!',
      }).expect(400);
    });

    it('lists, searches, renames and manages admin accounts', async () => {
      const uni = await newUniversity('list-uni');
      const list = await call(
        'get',
        '/platform/universities?search=LIST-UNI',
        platform.token,
      );
      expect(list.status).toBe(200);
      expect(list.body.items.map((u: { code: string }) => u.code)).toEqual([
        'list-uni',
      ]);
      expect(list.body.total).toBe(1);

      const renamed = await call(
        'patch',
        `/platform/universities/${uni.id}`,
        platform.token,
        {
          name: 'Renamed University',
        },
      );
      expect(renamed.body.name).toBe('Renamed University');

      const second = await call(
        'post',
        `/platform/universities/${uni.id}/admins`,
        platform.token,
        {
          email: 'second@list-uni.test',
          fullName: 'Second Admin',
          initialPassword: STRONG,
        },
      );
      expect(second.status).toBe(201);
      const admins = await call(
        'get',
        `/platform/universities/${uni.id}/admins`,
        platform.token,
      );
      expect(admins.body.total).toBe(2);

      await call(
        'post',
        `/platform/university-admins/${second.body.id}/deactivate`,
        platform.token,
      ).expect(200);
      expect((await login('second@list-uni.test', STRONG)).status).toBe(401);
      await call(
        'post',
        `/platform/university-admins/${second.body.id}/activate`,
        platform.token,
      ).expect(200);
      expect((await login('second@list-uni.test', STRONG)).status).toBe(200);
    });

    it('deactivating a university ends its sessions and logins; reactivation restores them', async () => {
      const uni = await newUniversity('off-uni');
      await call('get', '/admin/users', uni.token).expect(200);
      await call(
        'post',
        `/platform/universities/${uni.id}/deactivate`,
        platform.token,
      ).expect(200);
      await call('get', '/admin/users', uni.token).expect(401);
      expect((await login(uni.email, STRONGER)).status).toBe(401);
      await call(
        'post',
        `/platform/universities/${uni.id}/activate`,
        platform.token,
      ).expect(200);
      expect((await login(uni.email, STRONGER)).status).toBe(200);
    });

    it('resets a University Admin password, forcing a change and ending sessions', async () => {
      const uni = await newUniversity('reset-uni');
      await call(
        'post',
        `/platform/university-admins/${uni.adminId}/reset-password`,
        platform.token,
        {
          newPassword: 'Short',
        },
      ).expect(400);
      await call(
        'post',
        `/platform/university-admins/${uni.adminId}/reset-password`,
        platform.token,
        {
          newPassword: STRONG,
        },
      ).expect(204);
      await call('get', '/admin/users', uni.token).expect(401);
      const temp = await tokenOf(uni.email, STRONG);
      expect((await call('get', '/admin/users', temp)).body.code).toBe(
        'PASSWORD_CHANGE_REQUIRED',
      );
    });
  });

  describe('role separation', () => {
    it('keeps platform and university endpoints apart, with no implicit PLATFORM_ADMIN tenant access', async () => {
      const uni = await newUniversity('roles-uni');
      const lecturer = await seedUser(sql, {
        role: 'LECTURER',
        universityId: uni.id,
      });
      const student = await seedUser(sql, {
        role: 'STUDENT',
        universityId: uni.id,
      });
      const lecturerToken = await tokenOf(lecturer.email, lecturer.password);
      const studentToken = await tokenOf(student.email, student.password);

      for (const token of [uni.token, lecturerToken, studentToken]) {
        await call('get', '/platform/universities', token).expect(403);
        await call('post', '/platform/universities', token, {}).expect(403);
      }
      for (const token of [platform.token, lecturerToken, studentToken]) {
        await call('get', '/admin/users', token).expect(403);
        await call('get', '/admin/terms', token).expect(403);
      }
      await http().get('/api/v1/platform/universities').expect(401);
      await http().get('/api/v1/admin/terms').expect(401);
    });
  });

  describe('university admin: lecturers and students', () => {
    it('creates, lists, searches, edits and deactivates accounts', async () => {
      const uni = await newUniversity('acc-uni');
      const lecturer = await call('post', '/admin/users', uni.token, {
        role: 'LECTURER',
        email: 'Lecturer.One@acc-uni.test',
        fullName: 'Lecturer One',
        initialPassword: STRONG,
      });
      expect(lecturer.status).toBe(201);
      expect(lecturer.body).toMatchObject({
        role: 'LECTURER',
        universityId: uni.id,
        email: 'lecturer.one@acc-uni.test',
        mustChangePassword: true,
        isActive: true,
      });
      const student = await call('post', '/admin/users', uni.token, {
        role: 'STUDENT',
        email: 'student.one@acc-uni.test',
        fullName: 'Student One',
        initialPassword: STRONG,
      });
      expect(student.status).toBe(201);

      // Provisioned account signs in, must change the password, then works.
      const temp = await tokenOf('student.one@acc-uni.test', STRONG);
      const me = await call('get', '/auth/me', temp);
      expect(me.body.mustChangePassword).toBe(true);
      await call('post', '/auth/change-password', temp, {
        currentPassword: STRONG,
        newPassword: STRONGER,
      }).expect(204);
      const studentToken = await tokenOf('student.one@acc-uni.test', STRONGER);
      expect(
        (await call('get', '/auth/me', studentToken)).body.mustChangePassword,
      ).toBe(false);

      const all = await call('get', '/admin/users', uni.token);
      expect(all.body.total).toBe(2);
      const onlyStudents = await call(
        'get',
        '/admin/users?role=STUDENT',
        uni.token,
      );
      expect(
        onlyStudents.body.items.map((u: { role: string }) => u.role),
      ).toEqual(['STUDENT']);
      const found = await call(
        'get',
        '/admin/users?search=LECTURER',
        uni.token,
      );
      expect(found.body.items).toHaveLength(1);
      await call('get', '/admin/users?pageSize=1&page=2', uni.token).expect(
        200,
      );
      await call('get', '/admin/users?pageSize=1000', uni.token).expect(400);

      const edited = await call(
        'patch',
        `/admin/users/${lecturer.body.id}`,
        uni.token,
        {
          fullName: 'Lecturer Uno',
        },
      );
      expect(edited.body.fullName).toBe('Lecturer Uno');

      await call(
        'post',
        `/admin/users/${student.body.id}/deactivate`,
        uni.token,
      ).expect(200);
      await call('get', '/auth/me', studentToken).expect(401);
      expect((await login('student.one@acc-uni.test', STRONGER)).status).toBe(
        401,
      );
      const inactive = await call(
        'get',
        '/admin/users?status=inactive',
        uni.token,
      );
      expect(inactive.body.total).toBe(1);
      await call(
        'post',
        `/admin/users/${student.body.id}/activate`,
        uni.token,
      ).expect(200);
      expect((await login('student.one@acc-uni.test', STRONGER)).status).toBe(
        200,
      );
    });

    it('rejects duplicate emails (globally), weak passwords and privileged roles', async () => {
      const uni = await newUniversity('val-uni');
      const other = await newUniversity('val-other');
      const body = {
        role: 'LECTURER',
        email: 'dup@val.test',
        fullName: 'Dup',
        initialPassword: STRONG,
      };
      await call('post', '/admin/users', uni.token, body).expect(201);
      await call('post', '/admin/users', uni.token, body).expect(409);
      await call('post', '/admin/users', other.token, body).expect(409);
      await call('post', '/admin/users', uni.token, {
        ...body,
        email: 'x@val.test',
        initialPassword: 'password12345678',
      }).expect(400);
      await call('post', '/admin/users', uni.token, {
        ...body,
        email: 'y@val.test',
        role: 'UNIVERSITY_ADMIN',
      }).expect(400);
      await call('post', '/admin/users', uni.token, {
        ...body,
        email: 'z@val.test',
        role: 'PLATFORM_ADMIN',
      }).expect(400);
      await call('post', '/admin/users', uni.token, {
        ...body,
        email: 'not-an-email',
      }).expect(400);
      // A client-supplied university identifier is never accepted.
      const spoof = await call('post', '/admin/users', uni.token, {
        ...body,
        email: 'spoof@val.test',
        universityId: other.id,
      });
      expect(spoof.status).toBe(400);
    });

    it('resets a password: temporary, forces a change, ends sessions', async () => {
      const uni = await newUniversity('pw-uni');
      const created = await call('post', '/admin/users', uni.token, {
        role: 'STUDENT',
        email: 'pw@pw-uni.test',
        fullName: 'Pw Student',
        initialPassword: STRONG,
      });
      const first = await tokenOf('pw@pw-uni.test', STRONG);
      await call(
        'post',
        `/admin/users/${created.body.id}/reset-password`,
        uni.token,
        {
          newPassword: STRONGER,
        },
      ).expect(204);
      await call('get', '/auth/me', first).expect(401);
      expect((await login('pw@pw-uni.test', STRONG)).status).toBe(401);
      const again = await tokenOf('pw@pw-uni.test', STRONGER);
      expect(
        (await call('get', '/auth/me', again)).body.mustChangePassword,
      ).toBe(true);
    });
  });

  describe('cross-tenant isolation', () => {
    it("never reveals or modifies another university's users or terms", async () => {
      const a = await newUniversity('iso-a');
      const b = await newUniversity('iso-b');
      const bUser = (
        await call('post', '/admin/users', b.token, {
          role: 'STUDENT',
          email: 'victim@iso-b.test',
          fullName: 'Victim',
          initialPassword: STRONG,
        })
      ).body;
      const bTerm = (
        await call('post', '/admin/terms', b.token, {
          code: 'shared-code',
          name: 'B Term',
          startDate: '2026-09-01',
          endDate: '2027-01-15',
        })
      ).body;

      // Lists contain only the caller's own data, even with a spoofed filter.
      const users = await call(
        'get',
        '/admin/users?universityId=' + b.id,
        a.token,
      );
      expect(users.status).toBe(400);
      expect((await call('get', '/admin/users', a.token)).body.items).toEqual(
        [],
      );
      expect((await call('get', '/admin/terms', a.token)).body.items).toEqual(
        [],
      );

      for (const path of [
        `/admin/users/${bUser.id}`,
        `/admin/terms/${bTerm.id}`,
      ]) {
        await call('get', path, a.token).expect(404);
        await call('patch', path, a.token, { name: 'x', fullName: 'x' }).expect(
          400,
        );
      }
      await call('patch', `/admin/users/${bUser.id}`, a.token, {
        fullName: 'Hacked',
      }).expect(404);
      await call('patch', `/admin/terms/${bTerm.id}`, a.token, {
        name: 'Hacked',
      }).expect(404);
      await call('post', `/admin/users/${bUser.id}/deactivate`, a.token).expect(
        404,
      );
      await call('post', `/admin/users/${bUser.id}/reset-password`, a.token, {
        newPassword: STRONG,
      }).expect(404);

      // B's own admin and the platform admin account are not manageable via /admin/users.
      await call('get', `/admin/users/${b.adminId}`, a.token).expect(404);
      await call('get', `/admin/users/${b.adminId}`, b.token).expect(404);

      const untouched = await sql.query(
        `SELECT is_active, full_name FROM users WHERE id = $1`,
        [bUser.id],
      );
      expect(untouched.rows[0]).toEqual({
        is_active: true,
        full_name: 'Victim',
      });

      // The same term code is allowed in another university.
      await call('post', '/admin/terms', a.token, {
        code: 'shared-code',
        name: 'A Term',
        startDate: '2026-09-01',
        endDate: '2027-01-15',
      }).expect(201);
    });
  });

  describe('academic terms', () => {
    it('creates, lists, filters and updates terms with validation', async () => {
      const uni = await newUniversity('term-uni');
      const created = await call('post', '/admin/terms', uni.token, {
        code: ' 2026-HK1 ',
        name: ' Semester 1, 2026 ',
        startDate: '2026-09-01',
        endDate: '2027-01-15',
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        universityId: uni.id,
        code: '2026-hk1',
        name: 'Semester 1, 2026',
        startDate: '2026-09-01',
        endDate: '2027-01-15',
        status: 'PLANNED',
      });

      await call('post', '/admin/terms', uni.token, {
        code: '2026-hk1',
        name: 'Duplicate',
        startDate: '2026-09-01',
        endDate: '2027-01-15',
      }).expect(409);
      for (const [startDate, endDate] of [
        ['2026-02-31', '2027-01-15'],
        ['2026-09-01', '2026-09-01'],
        ['2026-09-02', '2026-09-01'],
        ['01/09/2026', '2027-01-15'],
      ]) {
        await call('post', '/admin/terms', uni.token, {
          code: 'bad-dates',
          name: 'Bad',
          startDate,
          endDate,
        }).expect(400);
      }

      await call('post', '/admin/terms', uni.token, {
        code: '2027-hk2',
        name: 'Semester 2, 2027',
        startDate: '2027-02-01',
        endDate: '2027-06-30',
      }).expect(201);

      const all = await call('get', '/admin/terms', uni.token);
      expect(all.body.items.map((t: { code: string }) => t.code)).toEqual([
        '2027-hk2',
        '2026-hk1',
      ]);
      const active = await call('get', '/admin/terms?status=ACTIVE', uni.token);
      expect(active.body.total).toBe(0);
      const found = await call(
        'get',
        '/admin/terms?search=semester 1',
        uni.token,
      );
      expect(found.body.total).toBe(1);

      const updated = await call(
        'patch',
        `/admin/terms/${created.body.id}`,
        uni.token,
        {
          status: 'ACTIVE',
          endDate: '2027-01-31',
        },
      );
      expect(updated.body).toMatchObject({
        status: 'ACTIVE',
        endDate: '2027-01-31',
      });
      await call('patch', `/admin/terms/${created.body.id}`, uni.token, {
        endDate: '2026-08-01',
      }).expect(400);
      await call(
        'patch',
        `/admin/terms/${created.body.id}`,
        uni.token,
        {},
      ).expect(400);
      await call('patch', `/admin/terms/${created.body.id}`, uni.token, {
        code: 'other',
      }).expect(400);
    });

    it('serializes inclusive date changes and enforces activation dates per university', async () => {
      const [a, b] = [
        await newUniversity('term-lock-a'),
        await newUniversity('term-lock-b'),
      ];
      const today = new Date(Date.now() + 7 * 3_600_000);
      today.setUTCHours(0, 0, 0, 0);
      const date = (days: number) =>
        new Date(today.getTime() + days * 86_400_000)
          .toISOString()
          .slice(0, 10);
      const term = (code: string, start: number, end: number) => ({
        code,
        name: code,
        startDate: date(start),
        endDate: date(end),
      });
      const create = (token: string, input: object) =>
        call('post', '/admin/terms', token, input);
      const edit = (id: string, input: object) =>
        call('patch', `/admin/terms/${id}`, a.token, input);
      const results = await Promise.all([
        create(a.token, term('overlap-a', -3, 0)),
        create(a.token, term('overlap-b', -3, 0)),
      ]);
      const winner = results.find((r) => r.status === 201);
      expect(winner).toBeDefined();
      const id = winner!.body.id as string;
      expect(results.find((r) => r.status === 409)?.body.code).toBe(
        'TERM_DATE_OVERLAP',
      );
      await create(b.token, term('other-university', -3, 0)).expect(201);
      await edit(id, { status: 'ACTIVE' }).expect(200);
      await edit(id, { status: 'CLOSED' }).expect(200);
      expect(
        (await create(a.token, term('closed-overlap', 0, 1))).body.code,
      ).toBe('TERM_DATE_OVERLAP');
      const next = await create(a.token, term('next', 1, 3)).expect(201);
      expect((await edit(next.body.id, { status: 'ACTIVE' })).body.code).toBe(
        'TERM_ACTIVATION_NOT_ALLOWED',
      );
      expect((await edit(next.body.id, { startDate: date(0) })).body.code).toBe(
        'TERM_DATE_OVERLAP',
      );
      expect((await create(a.token, term('expired', -10, -5))).body.code).toBe(
        'TERM_EXPIRED',
      );
      const historical = await sql.query<{ id: string }>(
        `INSERT INTO academic_terms (university_id, code, name, start_date, end_date, updated_at)
         VALUES ($1, 'historical', 'Historical', $2, $3, now()) RETURNING id`,
        [a.id, date(-10), date(-5)],
      );
      expect(
        (await edit(historical.rows[0].id, { status: 'ACTIVE' })).body.code,
      ).toBe('TERM_ACTIVATION_NOT_ALLOWED');
    });

    it('enforces integrity in the database itself', async () => {
      const a = await seedUniversity(sql);
      const b = await seedUniversity(sql);
      const insert = (
        universityId: string,
        code: string,
        start: string,
        end: string,
      ) =>
        sql.query(
          `INSERT INTO academic_terms (university_id, code, name, start_date, end_date, updated_at)
           VALUES ($1, $2, 'T', $3, $4, now()) RETURNING id`,
          [universityId, code, start, end],
        );
      const ok = await insert(a, 't1', '2026-01-01', '2026-06-01');
      await expect(insert(a, 't1', '2026-01-01', '2026-06-01')).rejects.toThrow(
        /unique/i,
      );
      await expect(insert(a, 'T2', '2026-01-01', '2026-06-01')).rejects.toThrow(
        /code_format/,
      );
      await expect(insert(a, 't3', '2026-06-01', '2026-06-01')).rejects.toThrow(
        /date_order/,
      );
      await expect(
        sql.query(
          `UPDATE academic_terms SET university_id = $1 WHERE id = $2`,
          [b, ok.rows[0].id],
        ),
      ).rejects.toThrow(/immutable/);
      await expect(
        sql.query(`DELETE FROM universities WHERE id = $1`, [a]),
      ).rejects.toThrow(/foreign key/i);
    });
  });
});
