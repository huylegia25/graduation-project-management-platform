# Milestone 3 technical evidence: University and academic administration

Status: implemented and verified locally (disposable PostgreSQL). Not applied to hosted Supabase, not pushed. Production
keeps authentication disabled (Option A, D-020), so these features exist only in local/Development/Preview environments.

## 1. Implemented functional requirements

| ID | Requirement | Actor |
|---|---|---|
| FR-M3-01 | Create, list, search, rename, deactivate and reactivate universities | PLATFORM_ADMIN |
| FR-M3-02 | Create the first University Administrator together with the university (one transaction) | PLATFORM_ADMIN |
| FR-M3-03 | List, create, edit, deactivate, reactivate and reset the password of University Administrator accounts | PLATFORM_ADMIN |
| FR-M3-04 | Create, list (search, role and status filters, pagination), edit, deactivate, reactivate and reset the password of lecturer and student accounts of the own university | UNIVERSITY_ADMIN |
| FR-M3-05 | Create, list (search, status filter, pagination) and edit academic terms of the own university | UNIVERSITY_ADMIN |
| FR-M3-06 | Provisioned or reset accounts must change the temporary password at first sign-in | All provisioned users |
| FR-M3-07 | Deactivation or password reset ends all sessions of the user; deactivating a university blocks all of its users | System |
| FR-M3-08 | A PLATFORM_ADMIN cannot read or change lecturers, students or terms; a UNIVERSITY_ADMIN cannot reach another university | System |

Not in scope (later milestones): workflow configuration, projects, registrations, reports, documents, audit log.

## 2. Use cases

```mermaid
flowchart LR
    PA([Platform Admin]) --> U1[Manage universities]
    PA --> U2[Manage University Admin accounts]
    UA([University Admin]) --> U3[Manage lecturer and student accounts]
    UA --> U4[Manage academic terms]
    U2 -. includes .-> U5[Temporary password and forced change]
    U3 -. includes .-> U5
    ANY([Provisioned user]) --> U6[Change temporary password at first sign-in]
```

## 3. Database

Only one table was added (`academic_terms`, migration `20261219120000_create_academic_terms`). `universities` and `users`
are reused unchanged.

```mermaid
erDiagram
    universities ||--o{ users : "university_id (RESTRICT)"
    universities ||--o{ academic_terms : "university_id (RESTRICT)"
    users ||--o{ auth_session_families : "user_id"
    auth_session_families ||--o{ auth_refresh_tokens : "family_id"
    universities {
        uuid id PK
        varchar code UK
        varchar name
        boolean is_active
    }
    users {
        uuid id PK
        uuid university_id FK "NULL only for PLATFORM_ADMIN"
        user_role role
        varchar email UK
        varchar full_name
        boolean is_active
        boolean must_change_password
        int session_version
    }
    academic_terms {
        uuid id PK
        uuid university_id FK
        varchar code "UK with university_id"
        varchar name
        date start_date
        date end_date "CHECK end_date > start_date"
        term_status status "PLANNED, ACTIVE, CLOSED"
        timestamptz created_at
        timestamptz updated_at
    }
```

`academic_terms` constraints: unique (`university_id`, `code`); index (`university_id`, `status`); CHECK on the code pattern,
non-blank trimmed name and `end_date > start_date`; trigger making `id`, `university_id` and `created_at` immutable; RLS
enabled with privileges revoked from PUBLIC/anon/authenticated/service_role (same pattern as earlier tables).

## 4. Key workflows

### 4.1 University and first administrator provisioning

```mermaid
sequenceDiagram
    actor PA as Platform Admin
    participant W as Web
    participant API as API (UniversitiesController)
    participant DB as PostgreSQL
    actor UA as New University Admin
    PA->>W: Fill code, name, admin email, temporary password
    W->>API: POST /api/v1/platform/universities
    API->>API: Role guard, password policy, hash (scrypt)
    API->>DB: BEGIN; insert university; insert admin (must_change_password = true); COMMIT
    API-->>W: 201 (university and admin, no hash)
    UA->>API: POST /auth/login
    API-->>UA: Session restricted to change-password
    UA->>API: POST /auth/change-password
    API->>DB: New hash, must_change_password = false, session_version + 1, sessions revoked
    UA->>API: Sign in again with the new password
```

### 4.2 Account deactivation (tenant scoped)

```mermaid
sequenceDiagram
    actor UA as University Admin
    participant API as API (UniversityUsersService)
    participant DB as PostgreSQL
    UA->>API: POST /admin/users/:id/deactivate
    API->>API: tenant = principal.universityId (never from the client)
    API->>DB: UPDATE users WHERE id AND university_id = tenant AND role IN (LECTURER, STUDENT)
    alt record is in another university or has another role
        DB-->>API: 0 rows
        API-->>UA: 404 (nothing changed)
    else in scope
        API->>DB: is_active = false, session_version + 1, revoke open session families
        API-->>UA: 200
    end
```

## 5. API summary (prefix `/api/v1`)

| Role | Method and path | Purpose |
|---|---|---|
| PLATFORM_ADMIN | `GET /platform/universities` | List, search, filter (`search`, `status`, `page`, `pageSize`) |
| | `POST /platform/universities` | Create university and first admin |
| | `GET`, `PATCH /platform/universities/:id` | Read, rename |
| | `POST /platform/universities/:id/deactivate`, `/activate` | Change status |
| | `GET`, `POST /platform/universities/:id/admins` | List, create University Admins |
| | `PATCH /platform/university-admins/:userId` | Edit name or email |
| | `POST /platform/university-admins/:userId/deactivate`, `/activate`, `/reset-password` | Account lifecycle |
| UNIVERSITY_ADMIN | `GET`, `POST /admin/users` | List (`role`, `status`, `search`), create lecturer or student |
| | `GET`, `PATCH /admin/users/:id` | Read, edit |
| | `POST /admin/users/:id/deactivate`, `/activate`, `/reset-password` | Account lifecycle |
| | `GET`, `POST /admin/terms` | List, create terms |
| | `GET`, `PATCH /admin/terms/:id` | Read, update (code is immutable) |

Errors: 400 validation (unknown properties such as `universityId` or `role` are rejected), 401, 403 (wrong role or
`PASSWORD_CHANGE_REQUIRED`), 404 (also for records of another tenant), 409 duplicate code or email.

## 6. Implementation notes

- Backend: `apps/api/src/administration/` (module, DTOs, `AccountsService` shared by both account services, universities,
  university-users and academic-terms services, two controllers). Reuses `DatabaseService`, `PasswordService`, the global
  authentication and deny-by-default authorization guards, `@Roles`, `scopeToUniversity` and `assertInTenant`.
- Tenant scope is derived from the authenticated principal; every query carries the scope in its `WHERE` clause.
- Frontend: `apps/web/src/features/admin/` (typed API client over the existing session manager, Zod schemas, shared dialogs
  and table kit, three pages) and role-aware navigation in `AppShell`. Routes: `/platform/universities`,
  `/university/users`, `/university/terms`.

## 7. Tests and actual results

| Check | Result |
|---|---|
| `npx vitest run --config ./vitest.config.db.ts` (apps/api, disposable PostgreSQL, 4 migrations) | 10 files, 152 tests passed |
| `npm test` (apps/api unit) | 14 files, 163 tests passed |
| `npm run test:e2e` (apps/api) | 2 files, 23 tests passed |
| `npm run lint`, `npx tsc --noEmit`, `npm run build` (apps/api) | passed |
| `npm test`, `npm run lint`, `npm run build` (apps/web) | 122 tests passed; lint clean; build succeeded (chunk-size warning only) |

Main cases in `apps/api/test/db/administration.db-spec.ts` (12 tests): create university plus first admin and forced first
login change; rollback when the admin email is duplicated; duplicate code/email gives 409; weak password gives 400; list,
search and rename; admin create, deactivate, activate and reset; university deactivation blocks sessions; role separation
(401/403, Platform Admin denied on `/admin/*`); lecturer/student CRUD, search and pagination; privileged role or `universityId`
in the body gives 400; cross-tenant users and terms give 404 with no data changed; term validation and DB-level constraints.

Browser run (integrated browser, disposable local environment, synthetic data): Platform Admin signed in, created a
university with first admin (short password rejected client-side), signed out; the new admin was forced to change the
temporary password, signed in, created a student and a lecturer, deactivated the student, and created a term (end before
start rejected, then accepted). All succeeded.

## 8. Screenshot checklist (owner)

1. Navigation of Platform Admin and University Admin.
2. Universities list with search and status filter.
3. New university dialog with a validation error.
4. Administrators dialog of a university.
5. Deactivate confirmation dialog.
6. Forced change-password page of a new admin.
7. Lecturers and students list with role/status filters and the "Password change pending" chip.
8. New account dialog; reset password dialog.
9. Academic terms list and the new/edit term dialog with the date error.

## 9. Known limitations

- Provisioning uses a temporary password typed by the administrator; no e-mail delivery or invitation link (D-021).
- No student or lecturer code field, no bulk import, no audit log (Milestone 7).
- Term status values (PLANNED/ACTIVE/CLOSED) are provisional and not enforced to be single-active; terms cannot be deleted.
- Admin password reset reuses the existing session-revocation reason `PASSWORD_CHANGE`.
- Frontend component tests for the new pages were not added; they were exercised by the browser run above.
- Hosted Supabase migration, Preview verification and Production are pending owner approval.

## 10. Owner decisions and hosted Development migration (actual results)

Owner decisions (2026-12-19): administrator-provided temporary passwords with mandatory change and no e-mail delivery; term statuses PLANNED, ACTIVE, CLOSED; Development migration, branch push and draft PR approved. Production is untouched (Option A).

Migration `20261219120000_create_academic_terms` was applied once with `prisma migrate deploy` to Supabase Development only (project `bmyr...dsbp`, session pooler 5432, strict TLS).
- Preflight: `migrate status` showed 3 applied and exactly one pending migration; both connection URLs pointed to the same project.
- Result: `migrate status` is up to date (4 migrations, none failed or rolled back); `migrate diff` datasource to schema reports no difference.
- Catalog check (read-only): 9 columns, 3 indexes (primary key, unique university/code, university/status), constraints 1 PK + 1 FK + 3 CHECK, trigger `academic_terms_guard_update_trg` enabled, RLS enabled with no policies, no grants to PUBLIC/anon/authenticated/service_role, enum `term_status` = PLANNED, ACTIVE, CLOSED.
- Data: `academic_terms` has 0 rows; no hosted synthetic accounts were seeded.