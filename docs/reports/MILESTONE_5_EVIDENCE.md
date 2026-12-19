# Milestone 5 Evidence: Topic Registration, Projects and Workflow Snapshots

Branch `feature/milestone-5-registration-projects` (from `main` at `51f4550`). Local only; the migration was applied to disposable PostgreSQL only. Decisions: D-023, D-024, D-025 in [../DECISIONS.md](../DECISIONS.md).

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

## 11. Known limitations

- One student per project, one project per student per term; no group UI, no project editing, cancellation or withdrawal of registrations.
- Direct creation is strictly limited to terms where TOPIC_REGISTRATION is disabled or absent (D-025); owner-accepted.
- Reviewer fallback to University Admin and the lecturer-approval semantics are provisional (D-024, OQ-016); owner-accepted.
- Reviewer assignment is by the student's preferred lecturer only; there is no allocation or queue policy.
- No notifications or audit log yet (Milestones 6 and 7); `registration_request_events` is the only history.
- Lists use a status filter and pagination only; no search.
- Hosted migration is pending owner approval; Production remains Option A (no database).
