# Milestone 5 Evidence: Topic Registration, Projects and Workflow Snapshots

Branch `feature/milestone-5-registration-projects` (from `main` at `51f4550`), draft PR #10. Migrations 6 and 7 are applied to Supabase Development only. Decisions: D-023 to D-028 in [../DECISIONS.md](../DECISIONS.md).

## 1. Implemented functional requirements

| Id | Requirement | Where |
| --- | --- | --- |
| FR-M5-1 | A student submits a topic registration for an open term whose published workflow enables TOPIC_REGISTRATION. | `POST /registrations` |
| FR-M5-2 | The registration pins the workflow version published at submission. | `registration_requests.workflow_configuration_id` |
| FR-M5-3 | The preferred lecturer (when the pinned settings require lecturer approval) or a University Admin approves, rejects, or requests a revision. | `POST /registrations/:id/review` |
| FR-M5-4 | The student revises and resubmits after a revision request; history is preserved. | `POST /registrations/:id/resubmit`, `registration_request_events` |
| FR-M5-5 | Approval atomically creates the project, student and supervisor rows and the workflow snapshot copied from the pinned version. | `RegistrationsService.review` |
| FR-M5-6 | A University Admin creates a project directly when TOPIC_REGISTRATION is disabled for the term. | `POST /projects` |
| FR-M5-7 | Role-scoped lists and details of registrations and projects, including the workflow snapshot. | `GET /registrations`, `GET /projects` |
| FR-M5-8 | Project creation is blocked without a published configuration and in CLOSED terms. | error codes below |

Out of scope (later milestones): progress reports, final documents, completion, notifications, audit logs, project editing or cancellation, group-project UI.

## 2. Actors and use cases

```mermaid
flowchart LR
  S([STUDENT]) --> U1[Submit registration]
  S --> U2[Resubmit after revision request]
  S --> U3[View own registrations and project]
  L([LECTURER]) --> U4[Review registrations naming them]
  L --> U5[View supervised projects]
  A([UNIVERSITY_ADMIN]) --> U4
  A --> U6[Create project directly]
  A --> U7[View all registrations and projects of the university]
```

## 3. Business rules and registration states

States: `PENDING`, `REVISION_REQUESTED`, `APPROVED` (terminal), `REJECTED` (terminal).

```mermaid
stateDiagram-v2
  [*] --> PENDING: submit
  PENDING --> APPROVED: approve (creates project)
  PENDING --> REJECTED: reject (comment required)
  PENDING --> REVISION_REQUESTED: request revision (comment required)
  REVISION_REQUESTED --> PENDING: student resubmits
```

Rules:

- Submission needs an open term (not CLOSED, `TERM_CLOSED`), a published configuration (`WORKFLOW_NOT_PUBLISHED`), TOPIC_REGISTRATION enabled (`REGISTRATION_NOT_AVAILABLE`), a preferred lecturer when `requireLecturerPreference` is set, no existing project in the term (`STUDENT_ALREADY_HAS_PROJECT`) and no open registration (`OPEN_REGISTRATION_EXISTS`). After a rejection a new registration may be submitted.
- Review settings (`lecturerApprovalRequired`, `requireLecturerPreference`) come from the pinned version, not the latest one.
- Reviewers: the preferred lecturer only if `lecturerApprovalRequired`; University Admin always (in-tenant) and must name the supervisor when there is no preferred lecturer. A non-related lecturer or a foreign tenant gets 404. Reviewing a non-PENDING request gives 409 `REGISTRATION_NOT_REVIEWABLE`; a CLOSED term blocks review.
- Direct creation is allowed only if the published configuration has TOPIC_REGISTRATION disabled or absent (`DIRECT_CREATION_NOT_ALLOWED`); it needs an active student and 1 to 5 active lecturers of the same university.
- One project per student per term (database unique). A pinned version stays valid after it becomes SUPERSEDED.

## 4. Database changes

Migration `20261221120000_create_projects_and_registrations` (6th migration). New enums: `project_status`, `project_source`, `registration_status`, `registration_event_type`. New tables below; `users` gains unique (`id`, `university_id`) and `workflow_configurations` gains unique (`id`, `academic_term_id`) to support composite tenant-safe foreign keys.

```mermaid
erDiagram
  academic_terms ||--o{ projects : contains
  academic_terms ||--o{ registration_requests : receives
  users ||--o{ project_students : is_student
  users ||--o{ project_supervisors : supervises
  users ||--o{ registration_requests : submits
  projects ||--o{ project_students : has
  projects ||--o{ project_supervisors : has
  projects ||--|| project_workflow_snapshots : has
  project_workflow_snapshots ||--o{ project_workflow_component_snapshots : copies
  workflow_configurations ||--o{ project_workflow_snapshots : source_of
  workflow_configurations ||--o{ registration_requests : pinned_by
  workflow_component_definitions ||--o{ project_workflow_component_snapshots : defines
  registration_requests ||--o{ registration_request_events : history
  registration_requests |o--o| projects : creates
```

Integrity enforced in PostgreSQL (SQL-only, not modelled by Prisma): composite FKs so a project, student, lecturer, term, registration and snapshot source always belong to the same university and term; role checks on student and lecturer columns; unique (`student_id`, `academic_term_id`) on `project_students`; partial unique index for one open registration per student and term; status-machine trigger and immutable identity and pinned-version columns on `registration_requests`; append-only triggers on `registration_request_events` and on both snapshot tables (UPDATE and DELETE rejected); guards that the snapshot source is PUBLISHED or SUPERSEDED and that snapshot components equal the source configuration components.

## 5. Sequence diagrams

### 5.1 Topic registration and review

```mermaid
sequenceDiagram
  actor S as Student
  actor R as Lecturer / Admin
  participant API as NestJS API
  participant DB as PostgreSQL
  S->>API: POST /registrations {termId, title, description, preferredLecturerId}
  API->>DB: term open? published configuration? TOPIC_REGISTRATION enabled?
  API->>DB: INSERT registration (PENDING, pinned configuration id) + SUBMITTED event
  API-->>S: 201 (workflowVersion)
  R->>API: POST /registrations/:id/review {decision, comment}
  alt REQUEST_REVISION
    API->>DB: status REVISION_REQUESTED + event
    S->>API: POST /registrations/:id/resubmit
    API->>DB: status PENDING + RESUBMITTED event
  else REJECT
    API->>DB: status REJECTED + event
  else APPROVE
    API->>DB: atomic approval (see 5.2)
  end
```

### 5.2 Approval, version pinning and project snapshot

```mermaid
sequenceDiagram
  actor A as University Admin
  actor S as Student
  actor L as Lecturer
  participant API as NestJS API
  participant DB as PostgreSQL
  A->>API: publish configuration v1
  S->>API: submit registration
  API->>DB: pin configuration v1 on the registration
  A->>API: publish configuration v2 (v1 becomes SUPERSEDED)
  L->>API: review APPROVE
  API->>DB: BEGIN; SELECT registration FOR UPDATE
  API->>DB: read pinned configuration v1 (SUPERSEDED is accepted)
  API->>DB: INSERT project, project_students, project_supervisors
  API->>DB: INSERT project_workflow_snapshots + component snapshots (copy of v1)
  API->>DB: registration APPROVED + project_id + APPROVED event; COMMIT
  API-->>L: 200
  Note over DB: Later publications never touch snapshots (UPDATE/DELETE rejected by triggers)
```

## 6. Registration-to-project activity diagram

```mermaid
flowchart TD
  A[Student submits registration] --> B{Term open, configuration published, topic registration enabled?}
  B -- no --> X[Rejected with an error code]
  B -- yes --> C[Pin published configuration version; status PENDING]
  C --> D{Reviewer decision}
  D -- request revision --> E[REVISION_REQUESTED] --> F[Student resubmits] --> C
  D -- reject --> G[REJECTED]
  D -- approve --> H[Lock registration row]
  H --> I{Still PENDING?}
  I -- no --> Y[409, no second project]
  I -- yes --> J[Create project, members, supervisor]
  J --> K[Copy snapshot from pinned configuration]
  K --> L[APPROVED, link project]
```

## 7. API summary (prefix `/api/v1`)

| Method and path | Roles | Purpose |
| --- | --- | --- |
| `GET /registrations/options` | STUDENT | Terms (with `available`, `workflowVersion`, `requireLecturerPreference`) and lecturers |
| `GET /registrations`, `GET /registrations/:id` | STUDENT, LECTURER, UNIVERSITY_ADMIN | Role-scoped list and detail with `canReview`, `rules`, `workflowVersion`, `workflowStatus`, `events` |
| `POST /registrations` | STUDENT | Submit (201) |
| `POST /registrations/:id/resubmit` | STUDENT | Resubmit after a revision request |
| `POST /registrations/:id/review` | LECTURER, UNIVERSITY_ADMIN | `decision` APPROVE, REJECT or REQUEST_REVISION |
| `GET /projects`, `GET /projects/:id` | STUDENT, LECTURER, UNIVERSITY_ADMIN | Role-scoped; detail includes `workflowSnapshot` |
| `POST /projects` | UNIVERSITY_ADMIN | Direct creation (201) |

University scope always comes from the authenticated user; foreign-tenant records return 404.

## 8. Frontend pages

| Route | Role | Page |
| --- | --- | --- |
| `/student/registrations` | STUDENT | List, new registration dialog, detail with history, resubmit |
| `/student/projects` | STUDENT | My project with workflow snapshot |
| `/lecturer/registrations` | LECTURER | List, detail, approve, reject, request revision |
| `/lecturer/projects` | LECTURER | Supervised projects with snapshot |
| `/university/registrations` | UNIVERSITY_ADMIN | All registrations, review with supervisor selection |
| `/university/projects` | UNIVERSITY_ADMIN | Projects, snapshot view, New project dialog |

All pages have loading, empty, success and error states.

## 9. Verification results (actual)

Automated, run locally on 2026-12-19/21:

| Suite | Result |
| --- | --- |
| API unit (`npm test`) | 166 passed |
| API e2e (`npm run test:e2e`) | 23 passed |
| Database integration (`npm run test:db`, disposable PostgreSQL) | 179 passed (165 + 14 new in `test/db/projects.db-spec.ts`; `migrations.db-spec.ts` covers six migrations) |
| Web (`npm test`) | 127 passed |
| Lint, tsc, builds, Prisma validate, schema drift | see section 9.3 |

### 9.1 New database integration tests (`projects.db-spec.ts`)

Missing published configuration (a draft does not count); v1 then registration, v2, approval gives a v1 snapshot (BIWEEKLY) and a later v3 leaves it unchanged, snapshot UPDATE and DELETE rejected by triggers; reviewer rules and cross-tenant 404; revision, resubmit and reject history; admin review when lecturer approval is not required; required lecturer preference; concurrent double approval (one 200, one 409, exactly one project); CLOSED term; direct creation with a disabled component and duplicate prevention; direct creation blocked while enabled; wrong-role and cross-tenant denial; role-scoped lists.

### 9.2 Local browser smoke test (disposable PostgreSQL, synthetic accounts)

1. University Admin published workflow v1 (TOPIC_REGISTRATION, PROGRESS_REPORTING BIWEEKLY) for term "Demo term 2026".
2. Student A submitted a registration in the UI: it listed as Pending, workflow v1.
3. Admin published v2 (PROGRESS_REPORTING WEEKLY).
4. Lecturer A approved in the UI: "Approved. The project was created." and history showed Submitted and Approved events.
5. Admin Projects page: project from "Online registration", snapshot "from configuration v1", PROGRESS_REPORTING `frequency: BIWEEKLY`, TOPIC_REGISTRATION settings; `GET /projects/:id` returned the same (version 1, BIWEEKLY) although v2 (WEEKLY) was current.

Result: pass. 

### 9.2b Follow-up browser smoke test (revision and direct creation)

Lecturer A requested a revision (an empty comment was refused by the UI, then "Please narrow the scope." was recorded); Student A resubmitted and the history showed Submitted, Revision requested and Resubmitted, status back to Pending with the preferred lecturer kept. University Admin New project: in the term with Topic Registration enabled the API answered 409 and the dialog showed "Projects cannot be created directly while online topic registration is enabled for this term."; in the term with Topic Registration disabled the project was created (source "Admin created", snapshot from configuration v1, TOPIC_REGISTRATION disabled). Result: pass.

### 9.2c Supabase Development migration

Target `bmyr...dsbp` (both URLs, session pooler 5432 for the CLI); `migrate status` showed exactly `20261221120000_create_projects_and_registrations` pending; `prisma migrate deploy` exit 0; afterwards `migrate status` up to date (6 migrations), `migrate diff` no difference, 7/7 tables, RLS enabled on all, 8 triggers, 0 projects and registrations. No accounts seeded; Production untouched.

Other negative paths were verified by database integration tests. The launcher needed no change; the term and workflow were created through the API/UI.

### 9.3 Consolidated regression

See the completion report and [../PROJECT_STATUS.md](../PROJECT_STATUS.md) (Milestone 5). Recorded results: API lint (oxlint type-aware) no warnings after fixing one; API build succeeds; web eslint, `tsc -b` and `vite build` succeed; the schema-drift test (`migrate diff` against `schema.prisma`) reports no drift.

## 10. Screenshot checklist (priority order)

Preparation: `cd apps\api; npm run build; npm run local:integration` (credentials path printed), then `cd apps\web; $env:VITE_API_BASE_URL='http://127.0.0.1:3100'; npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`. Create a term as University Admin (`/university/terms`), publish workflow v1 (`/university/terms/:termId/workflow`) enabling Topic Registration (lecturer approval on, preferred lecturer required) and Progress Reporting BIWEEKLY.

| # | Filename | Route | Role | Steps |
| --- | --- | --- | --- | --- |
| 1 | `m5-01-student-new-registration.png` | `/student/registrations` | Student A | New registration dialog filled, showing term with workflow version |
| 2 | `m5-02-student-registration-pending-v1.png` | `/student/registrations` | Student A | List after submit: Pending, Workflow v1 |
| 3 | `m5-03-workflow-v2-published.png` | `/university/terms/:termId/workflow` | University Admin | Publish v2 (Progress Reporting WEEKLY) after step 2 |
| 4 | `m5-04-lecturer-review.png` | `/lecturer/registrations` | Lecturer A | Review dialog with history and "Workflow v1 (superseded, still applies)" |
| 5 | `m5-05-registration-approved.png` | `/lecturer/registrations` | Lecturer A | After Approve: success message |
| 6 | `m5-06-project-snapshot-v1.png` | `/university/projects` | University Admin | View project: snapshot "from configuration v1", BIWEEKLY (key evidence of immutability) |
| 7 | `m5-07-student-project.png` | `/student/projects` | Student A | Own project with snapshot |
| 8 | `m5-08-revision-history.png` | `/student/registrations` | Student A | Second term: request revision with a comment, then show history |
| 9 | `m5-09-direct-creation-blocked.png` | `/university/projects` | University Admin | New project in a term with Topic Registration enabled: blocked message |
| 10 | `m5-10-swagger-registrations-projects.png` | `/api/docs` on the local API (if Swagger is enabled) | any | Registrations and Projects endpoints |

## 12. Extension: group registration, withdrawal, cancellation and graduation eligibility

Owner-approved extension of Milestone 5 (2026-12-19), local commit on the same branch. Decisions: D-026 to D-028. Migration `20261222120000_group_registration_withdrawal_cancellation` (7th, additive; migration 6 is untouched). **Verified on disposable PostgreSQL, then applied to Supabase Development only (section 12.10).** This supersedes the earlier "one student per project" rule (D-023, D-025, OQ-011): a project now has 1 to 5 students and a student has at most one active registration or project per term.

### 12.1 Group registration rules

- A registration has N `registration_members` rows; the submitting student (the representative, `registration_requests.student_id`) is member #1 and automatically CONFIRMED. Other members start PENDING and confirm or decline with `POST /registrations/:id/respond`.
- Members are chosen at submission (same university, active students, no duplicates, not graduated, no conflicting active registration or project in the term). Maximum 5 students (technical cap, D-026).
- Approval is blocked with 409 `MEMBERS_NOT_CONFIRMED` until every member is CONFIRMED. A declined member keeps approval blocked; the representative withdraws and resubmits a new registration.
- Only the representative may resubmit or withdraw; resubmission edits title, description and lecturer only (members are fixed).
- Approval atomically creates one project, one `project_students` row per member, the supervisors and one shared snapshot copied from the pinned version. Direct creation accepts `studentIds` (1 to 5) with the unchanged D-025 restrictions.
- Rejected and withdrawn registrations and cancelled projects are history: they release the students (`is_active = false`) but are never deleted.

### 12.2 Registration and project lifecycle

```mermaid
stateDiagram-v2
  [*] --> PENDING: submit (members PENDING, representative CONFIRMED)
  PENDING --> REVISION_REQUESTED: request revision
  REVISION_REQUESTED --> PENDING: representative resubmits
  PENDING --> APPROVED: approve (all members CONFIRMED)
  PENDING --> REJECTED: reject
  PENDING --> WITHDRAWN: representative withdraws
  REVISION_REQUESTED --> WITHDRAWN: representative withdraws
  APPROVED --> [*]
  REJECTED --> [*]
  WITHDRAWN --> [*]
```

```mermaid
stateDiagram-v2
  [*] --> IN_PROGRESS: approval or direct creation
  IN_PROGRESS --> CANCELLED: University Admin cancels (reason required)
  IN_PROGRESS --> COMPLETED: later milestone (fixtures only in M5)
  CANCELLED --> [*]: read-only, students may register again
  COMPLETED --> [*]: read-only, students graduated
```

### 12.3 Authorization matrix

| Action | Student representative | Other group member | Lecturer | University Admin (same university) |
| --- | --- | --- | --- | --- |
| Withdraw registration (PENDING, REVISION_REQUESTED) | yes | no (403/404) | no | no |
| Confirm or decline membership | n/a (auto-confirmed) | yes, own row, while open | no | no |
| Resubmit | yes | no | no | no |
| Cancel an approved, non-terminal project (reason required) | no | no | no | yes |
| Cancel COMPLETED or CANCELLED project | no | no | no | no (409 `PROJECT_NOT_CANCELLABLE`) |

Students request cancellation through the external administrative process; there is no online request. CLOSED terms still block new registrations, direct creation, resubmission, member responses and approval, but withdrawal and cancellation are allowed there as administrative cleanup exceptions (D-027); the term is not reopened and no new registration can be made in it. A foreign university always gets 404.

### 12.4 Graduation eligibility

A student with a `project_students` row on a COMPLETED project is graduated: cannot be a member of a new registration, cannot be added by direct creation, and is rechecked on approval (`STUDENT_GRADUATED`, also enforced by the DB function `assert_not_graduated`). All students of a completed group are affected. Accounts stay active (login, logout, password change); the student keeps read-only access to historical projects and registrations. The Student UI shows "Graduation completed" and disables New registration. The reusable guards are in `apps/api/src/projects/eligibility.ts` (`graduatedStudentIds`, `assertStudentsEligible`, `assertProjectActive` which throws `PROJECT_READ_ONLY` for terminal projects, for use by later workflow components). The Project Completion workflow itself is not implemented; tests and the smoke test set COMPLETED through SQL in the disposable database (D-028).

### 12.5 Database changes

New enum values `WITHDRAWN` (registration status and event type), new enum `registration_member_status`; `projects` gains `cancelled_at`, `cancelled_by`, `cancellation_reason` with a CHECK (all set iff CANCELLED); `project_students.is_active` (maintained by triggers); the old unique (`student_id`, `academic_term_id`) is replaced by a partial unique index on active rows; new table `registration_members` with composite tenant FKs and a partial unique index (one active claim per student and term); guard triggers (graduation, terminal and read-only projects, immutable member rows, release of members on leaving an open status and of students on cancellation).

```mermaid
erDiagram
  registration_requests ||--|{ registration_members : has
  users ||--o{ registration_members : participates
  projects ||--|{ project_students : has
  users ||--o{ project_students : member
  users |o--o{ projects : cancelled_by
  registration_members {
    uuid registration_request_id
    uuid student_id
    enum status "PENDING CONFIRMED DECLINED"
    bool is_active
  }
  project_students {
    uuid project_id
    uuid student_id
    bool is_active
  }
  projects {
    enum status "IN_PROGRESS CANCELLED COMPLETED"
    timestamptz cancelled_at
    text cancellation_reason
  }
```

### 12.6 Sequence diagrams

```mermaid
sequenceDiagram
  actor R as Representative
  actor M as Member
  actor L as Lecturer
  participant API as NestJS API
  participant DB as PostgreSQL
  R->>API: POST /registrations {memberStudentIds, ...}
  API->>DB: eligibility (tenant, active, not graduated, no conflict); pin v1
  M->>API: POST /registrations/:id/respond CONFIRM
  L->>API: review APPROVE
  API->>DB: BEGIN; lock registration; all members CONFIRMED? recheck eligibility
  API->>DB: INSERT project, N project_students, supervisors, ONE snapshot (copy of pinned v1); COMMIT
```

```mermaid
sequenceDiagram
  actor R as Representative
  actor L as Lecturer
  participant DB as PostgreSQL
  par withdraw
    R->>DB: BEGIN; SELECT registration FOR UPDATE; status open? set WITHDRAWN + event
  and approve
    L->>DB: BEGIN; SELECT registration FOR UPDATE (waits)
  end
  Note over DB: Exactly one wins; the loser gets 409 and no project is created after a withdrawal
```

### 12.7 API additions

| Method and path | Roles | Purpose |
| --- | --- | --- |
| `POST /registrations` | STUDENT | now accepts optional `memberStudentIds` (group) |
| `POST /registrations/:id/withdraw` | STUDENT (representative) | WITHDRAWN |
| `POST /registrations/:id/respond` | STUDENT (member) | `decision` CONFIRM or DECLINE |
| `POST /projects` | UNIVERSITY_ADMIN | now accepts `studentIds` |
| `POST /projects/:id/cancel` | UNIVERSITY_ADMIN | `reason` required, 409 if terminal |
| `GET /registrations/options` | STUDENT | adds `graduated` and the selectable students |

UI: group member picker, member status chips, confirm/decline alert, Withdraw with confirm dialog, graduated notice (`/student/registrations`); multi-student New project and Cancel project with reason and confirm dialog (`/university/projects`).

### 12.8 Verification (actual, 2026-12-19)

| Check | Result |
| --- | --- |
| API unit | 166 passed |
| API e2e | 23 passed |
| Database integration (`npm run test:db`, 13 files) | 192 passed (179 + 12 + 1 CLOSED-term cleanup test in `projects-group.db-spec.ts`; `migrations.db-spec.ts` replays seven migrations and checks drift). The full run (191) was executed before the CLOSED-term change; after it only `projects-group.db-spec.ts` and `projects.db-spec.ts` were re-run (27 passed, newly executed) |
| Web vitest | 128 passed (not re-run after the backend-only CLOSED-term change; web `npm run build`, newly executed, succeeded) |
| oxlint (type-aware), API build, `prisma validate`, web `tsc -b` and eslint, prettier on touched API files | pass |

New tests cover individual and group registration, member confirmation, group approval with one shared snapshot, cross-tenant and duplicate member rejection, student-only withdrawal, withdraw versus approve race, admin-only cancellation (and terminal/idempotency), re-registration after withdrawal and cancellation, graduation restrictions (individual, group, direct creation, approval recheck), read-only history, and v1 pinning with an unchanged snapshot after v2.

Browser smoke test (disposable PostgreSQL, synthetic accounts): the representative created a group registration with a second student (member chips "confirmed" and "pending"); the withdraw confirm dialog appeared (dismissed); the lecturer saw the approval blocked until the member confirmed; the member confirmed (no Withdraw button for the member); the lecturer approved and the project had both students and a v1 snapshot; the admin created a direct group project (two students) in a term with Topic Registration disabled; the admin cancelled the group project (empty reason refused, then confirmed): CANCELLED alert with admin, time and reason, no Cancel button; after SQL set a project to COMPLETED the member student saw "Graduation completed" and a disabled New registration button. Fix found: the Autocompletes now use `disableCloseOnSelect`. The withdraw confirmation and re-registration after cancellation are verified by database integration tests (the withdraw dialog was only opened and dismissed in that first run).

Follow-up browser run (after the CLOSED-term change, disposable PostgreSQL): student.a submitted a registration in an open term, opened Withdraw, confirmed "Withdraw this registration?": "Registration withdrawn.", status Withdrawn with a Withdrawn history event; the same student then registered again in the same term (new Pending row next to the Withdrawn one). In a second term whose status was set to CLOSED, student.a3 withdrew an existing Pending registration through the UI. Cancellation in a CLOSED term and all other CLOSED-term blocks are covered by the new database test.

### 12.10 Supabase Development migration (actual)

Target project `bmyr...dsbp` (DIRECT_URL session pooler 5432 and DATABASE_URL transaction pooler 6543, same project); migrations 1 to 6 unchanged (only two migration files were added since `51f4550`); `migrate status` before: 7 found, exactly `20261222120000_group_registration_withdrawal_cancellation` pending; `migrate deploy` exit 0; after: up to date; `migrate diff` datasource to schema: no difference; objects: `registration_members` (RLS on), `project_students.is_active`, 3 cancellation columns, WITHDRAWN in both enums, 4 new triggers, 2 partial unique indexes, old unique index removed, every public table has RLS; row counts unchanged (0 projects, registrations, project_students and terms; 1 user). Production untouched.

### 12.11 Consolidated owner smoke test and screenshot checklist (complete Milestone 5)

Preparation (Windows): `cd apps\api; npm run build; npm run local:integration` (prints synthetic credentials path; disposable database, deleted on stop; accounts `admin.a`, `lecturer.a`, `student.a`, `student.a2`, `student.a3`, `student.b`, `admin.b` at `@example.test`). In another shell: `cd apps\web; $env:VITE_API_BASE_URL='http://127.0.0.1:3100'; npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`. Tokens are in memory, so reloading logs out: sign in at `/login` and use the navigation menu. As `admin.a` create a term at `/university/terms`, set it ACTIVE and publish workflow v1 at `/university/terms/:termId/workflow` (Topic Registration on, lecturer approval and preference required; Progress Reporting BIWEEKLY). Create a second term with Topic Registration disabled for direct creation. The hosted Preview and Production have no database or accounts, so these checks are local only.

| Priority | Filename | Route | Role | Steps and what it proves |
| --- | --- | --- | --- | --- |
| 1 | `m5f-01-group-registration.png` | `/student/registrations` | student.a | New registration, add student.a2 as member; list shows Pending, Workflow v1 |
| 2 | `m5f-02-member-confirm.png` | `/student/registrations` | student.a2 | Member sees the confirm or decline alert; chips "confirmed" and "pending" |
| 3 | `m5f-03-approval-blocked.png` | `/lecturer/registrations` | lecturer.a | Approve before confirmation: blocked message |
| 4 | `m5f-04-workflow-v2-published.png` | `/university/terms/:termId/workflow` | admin.a | After step 1, publish v2 (Progress Reporting WEEKLY): v1 becomes superseded |
| 5 | `m5f-05-lecturer-review-pinned-v1.png` | `/lecturer/registrations` | lecturer.a | After the member confirms: review dialog shows "Workflow v1 (superseded, still applies)"; approve |
| 6 | `m5f-06-group-project-snapshot-v1.png` | `/university/projects` | admin.a | View the project: two students, snapshot "from configuration v1", BIWEEKLY (key evidence of version pinning and immutability) |
| 7 | `m5f-07-student-project.png` | `/student/projects` | student.a2 | Member sees the same project and snapshot |
| 8 | `m5f-08-withdraw-dialog.png` | `/student/registrations` | student.a3 | Create a registration, View, Withdraw: confirm dialog, then Withdrawn status and history |
| 9 | `m5f-09-re-registration.png` | `/student/registrations` | student.a3 | Register again: Pending row beside the Withdrawn row |
| 10 | `m5f-10-cancel-project.png` | `/university/projects` | admin.a | View project, Cancel project with a reason (empty reason refused), CANCELLED alert, no Cancel button |
| 11 | `m5f-11-graduated-notice.png` | `/student/registrations` | student of a COMPLETED project | Needs a project set to COMPLETED by SQL on the disposable database (no completion workflow yet): "Graduation completed" notice, New registration disabled |
| 12 | `m5f-12-direct-group-creation.png` | `/university/projects` | admin.a | New project with two students in the term without Topic Registration |
| 13 | `m5f-13-direct-creation-blocked.png` | `/university/projects` | admin.a | New project in a term with Topic Registration enabled: blocked message |
| 14 | `m5f-14-revision-history.png` | `/student/registrations` | student.a, lecturer.a | Request revision with a comment, resubmit: history |
| 15 | `m5f-15-closed-term-cleanup.png` | `/student/registrations` | student.a3 | In a term set CLOSED (via `/university/terms`), withdraw still works while New registration there is refused |
| 16 | `m5f-16-swagger.png` | `/api/docs` on the local API (if enabled) | any | Registrations and Projects endpoints |

### 12.9 Extension screenshot checklist (after preparation in section 10; extra students `student.a2`, `student.a3` exist in the launcher)

| # | Filename | Route | Role | Steps |
| --- | --- | --- | --- | --- |
| 1 | `m5x-01-group-registration.png` | `/student/registrations` | student.a | New registration with member student.a2 |
| 2 | `m5x-02-member-confirm.png` | `/student/registrations` | student.a2 | Confirm participation alert |
| 3 | `m5x-03-approval-blocked.png` | `/lecturer/registrations` | lecturer.a | Approve before confirmation: blocked message |
| 4 | `m5x-04-group-project-snapshot.png` | `/university/projects` | admin.a | Group project, two students, snapshot v1 (publish v2 before approving to show pinning) |
| 5 | `m5x-05-withdraw-dialog.png` | `/student/registrations` | student.a | Withdraw confirmation dialog |
| 6 | `m5x-06-cancel-project.png` | `/university/projects` | admin.a | Cancel dialog with reason, then CANCELLED alert |
| 7 | `m5x-07-graduated-notice.png` | `/student/registrations` | student of a COMPLETED project (set status via SQL on the disposable DB) | Notice and disabled button |
| 8 | `m5x-08-direct-group-creation.png` | `/university/projects` | admin.a | New project with two students in a term without Topic Registration |

## 11. Known limitations

- Group size is capped at 5 (technical, D-026); members cannot be changed after submission; a declined member means withdraw and resubmit. No notifications, so members find the confirmation on their Registrations page.
- Withdrawal and cancellation remain possible in CLOSED terms as administrative cleanup only (D-027); cancellation requests are external; no project editing; member replacement is deferred.
- Graduation is derived from COMPLETED projects; the completion workflow is a later milestone (D-028). Migrations 1 to 7 are applied to Supabase Development; Production remains Option A.
- Direct creation is strictly limited to terms where TOPIC_REGISTRATION is disabled or absent (D-025); owner-accepted.
- Reviewer fallback to University Admin and the lecturer-approval semantics are provisional (D-024, OQ-016); owner-accepted.
- Reviewer assignment is by the student's preferred lecturer only; there is no allocation or queue policy.
- No notifications or audit log yet (Milestones 6 and 7); `registration_request_events` is the only history.
- Lists use a status filter and pagination only; no search.
- Hosted migrations 6 and 7 are applied to Supabase Development only; Production remains Option A (no database).
