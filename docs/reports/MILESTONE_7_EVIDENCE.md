# Milestone 7 Evidence: Project Evaluation and Completion

Status: implemented locally on `feature/milestone-7-evaluation-completion`; not pushed, no PR, migration not applied to any hosted database. Decisions: D-033 to D-035. Open questions: OQ-012, OQ-013, OQ-019 (answered provisionally, owner to confirm).

## 1. Requirements and use cases

| Use case | Actor | Result |
| --- | --- | --- |
| UC-1 Record official evaluation | UNIVERSITY_ADMIN | New append-only version (defense date, result, comments) |
| UC-2 Confirm completion | STUDENT (project member), LECTURER (supervisor) | One confirmation per user, only when the snapshot requires it |
| UC-3 Complete project | UNIVERSITY_ADMIN | Status `COMPLETED` when every snapshot requirement is met; otherwise 409 |
| UC-4 View completion state | STUDENT, LECTURER (members), UNIVERSITY_ADMIN (own university) | Requirements, evaluation history, confirmations |
| UC-5 Graduation restriction | System | Completed students can no longer be registered, grouped or admin-assigned |

## 2. Business rules

- Requirements are read from the project's immutable workflow snapshot only (never the latest university configuration).
- PROGRESS_REPORTING enabled: at least one report exists and all reports are APPROVED. FINAL_DOCUMENT_SUBMISSION enabled: the latest document version is APPROVED. PROJECT_COMPLETION enabled: `requireEvaluationRecorded`, `requireStudentConfirmation`, `requireSupervisorConfirmation` add their requirements (all active students / all supervisors). PROJECT_COMPLETION disabled: those three do not apply.
- Evaluation has no grading scale, weights or thresholds (free-text result).
- Completion is refused in COMPLETED/CANCELLED projects (`PROJECT_READ_ONLY`) and CLOSED terms (`TERM_CLOSED`). It locks the project and its students, re-evaluates eligibility and updates in one transaction. A DB trigger forbids leaving COMPLETED.
- Graduation: `COMPLETED` is the only source (existing `eligibility.ts`, error `STUDENT_GRADUATED`). Graduated students keep an active account and read access.

## 3. Role and permission matrix

| Operation | PLATFORM_ADMIN | UNIVERSITY_ADMIN | LECTURER | STUDENT |
| --- | --- | --- | --- | --- |
| `GET /projects/:id/completion` | 403 | own university | supervised projects | own project |
| `POST /projects/:id/evaluations` | 403 | yes | 403 | 403 |
| `POST /projects/:id/completion/confirm` | 403 | 403 | supervisor only | member only |
| `POST /projects/:id/complete` | 403 | yes | 403 | 403 |

Cross-university or non-member access returns 404 (no existence leak).

## 4. Database design

Migration `20261224120000_project_evaluation_and_completion` (additive): `projects.completed_at`, `projects.completed_by`, check `projects_completion_check`, trigger `projects_completed_guard_trg`, tables `project_evaluations`, `project_completion_confirmations`, `audit_logs` (composite tenant foreign keys, append-only triggers, RLS and revoked privileges as in earlier migrations).

```mermaid
erDiagram
  projects ||--o{ project_evaluations : "has versions"
  projects ||--o{ project_completion_confirmations : "confirmed by"
  users ||--o{ project_evaluations : "recorded_by"
  users ||--o{ project_completion_confirmations : "user"
  users ||--o{ audit_logs : "actor"
  universities ||--o{ audit_logs : "tenant"
  projects { uuid id timestamptz completed_at uuid completed_by }
  project_evaluations { uuid id int version_number date defense_date varchar result text comments }
  project_completion_confirmations { uuid project_id uuid user_id role role timestamptz confirmed_at }
  audit_logs { uuid id varchar action varchar entity_type uuid entity_id jsonb details }
```

## 5. API summary (`/api/v1/projects/:projectId`)

`GET completion`, `POST evaluations`, `POST completion/confirm`, `POST complete`. Errors: `COMPLETION_REQUIREMENTS_NOT_MET`, `CONFIRMATION_NOT_REQUIRED`, `CONFIRMATION_ALREADY_RECORDED`, `PROJECT_READ_ONLY`, `TERM_CLOSED`, `STUDENT_GRADUATED` (409); validation 400. Documented in Swagger (Preview only).

## 6. Diagrams

```mermaid
sequenceDiagram
  actor A as University Admin
  participant API
  participant DB
  A->>API: POST /projects/:id/evaluations
  API->>DB: lock project, insert version N+1, audit entry
  API-->>A: completion view
  A->>API: POST /projects/:id/complete
  API->>DB: BEGIN; lock project and students; read snapshot, reports, document, evaluation, confirmations
  alt requirements met
    API->>DB: status COMPLETED, completed_at/by, audit entry; COMMIT
    API-->>A: 200 COMPLETED
  else not met
    API-->>A: 409 COMPLETION_REQUIREMENTS_NOT_MET
  end
```

```mermaid
flowchart TD
  S[Snapshot] --> R{Reporting enabled?}
  R -- yes --> R1[All reports APPROVED, at least one]
  R -- no --> D
  R1 --> D{Final document enabled?}
  D -- yes --> D1[Latest version APPROVED]
  D -- no --> C
  D1 --> C{PROJECT_COMPLETION enabled?}
  C -- yes --> C1[Evaluation, student and supervisor confirmations per flags]
  C -- no --> OK[Eligible]
  C1 --> OK
```

```mermaid
stateDiagram-v2
  [*] --> IN_PROGRESS
  IN_PROGRESS --> COMPLETED: admin completes (requirements met)
  IN_PROGRESS --> CANCELLED: admin cancels
  COMPLETED --> [*]
  CANCELLED --> [*]
```

## 7. Graduation eligibility design

No new mechanism. `graduatedStudentIds` treats a student as graduated when an active membership belongs to a `COMPLETED` project; `assertStudentsEligible` runs at registration submit, resubmit, approval, group-member confirmation and admin direct creation. Group projects: completing the project graduates every member.

## 8. Actual verification results (2026-12-19, local)

| Check | Result |
| --- | --- |
| API `npm run lint` (oxlint type-aware) | passed |
| API `npm test` | 18 files, 179 tests passed |
| API `npm run test:e2e` | 2 files, 23 tests passed |
| API `npm run test:db` (disposable PostgreSQL, includes migration replay with the 9 migrations) | full run passed (all 15 files) after the new test was fixed; no existing test broke. It was not rerun after later formatting-only edits to `completion.db-spec.ts` and the web changes. |
| `prisma validate`, API `npm run build` | passed |
| Web `npm run lint`, `npm test` (130), `npm run build` | passed |

New tests: `test/completion-rules.spec.ts` (3) and `test/db/completion.db-spec.ts` (4: requirement gating with evaluation versions, duplicate confirmation, tenant and role denial, read-only afterwards, audit entries, trigger blocking reopen; snapshot-driven rules incl. disabled PROJECT_COMPLETION; cancelled projects; group graduation).

### Browser end-to-end (real UI against the local disposable API, synthetic accounts)

Setup through the API: term, published workflow (reporting, documents, completion with all flags true) and one group project (student A, student A2, lecturer A). Everything else through the browser (Chromium, Vite dev server):

1. Student A submitted a weekly report, uploaded a PDF and confirmed completion.
2. Lecturer approved the report and the document, then confirmed.
3. Student A2 confirmed.
4. Admin pressed Complete project: rejected, UI showed "The completion requirements of this project are not all met yet." (evaluation missing).
5. Admin recorded the evaluation and pressed Complete project: project COMPLETED, panel showed "Completed on ... by Synthetic Admin A".
6. Student A signed in again: project listed as COMPLETED, read-only banner, full history readable, no action buttons.
7. Via API (no SQL): admin direct creation for student A and for student A2 in a new term returned 409 `STUDENT_GRADUATED`; an unrelated student was created normally.

Bug found by this run and fixed: the web client only surfaced whitelisted error codes, so the new codes showed a generic message until added to `KNOWN_ERROR_CODES` in `authTypes.ts`.

Not exercised in the browser: registration submit by a graduated student (the demo term had topic registration off; covered by existing DB tests with the same check).

## 9. Known limitations

- Provisional policy (admin evaluates and completes; confirmation rules); owner confirmation pending.
- No notifications (deferred, not in canonical M7 scope) and no audit-log UI.
- A graduated student's other active project in a different term is not auto-cancelled.
- A completed project cannot be reopened (DB trigger); a controlled reopen would need a new decision.
- The admin dialog still showed the Cancel project button on a project completed in the same session until reload (view not refreshed); the API refuses the cancellation.
- Hosted migration, Preview deployment and hosted smoke tests not done (local-only milestone).

## 10. Screenshot checklist (owner to capture; priority order)

| # | File | Role and route | Preparation | Caption |
| --- | --- | --- | --- | --- |
| 1 | `m7-01-requirements-unmet.png` | UNIVERSITY_ADMIN, `/university/projects`, project dialog | Project with all components, student/lecturer approvals done, no evaluation | Completion blocked: unmet requirements and error message |
| 2 | `m7-02-evaluation-recorded.png` | UNIVERSITY_ADMIN, same dialog | Record evaluation | Official evaluation version 1 |
| 3 | `m7-03-confirmations.png` | LECTURER, `/lecturer/projects` | Student(s) confirmed | Confirmations per member |
| 4 | `m7-04-completed-admin.png` | UNIVERSITY_ADMIN | Press Complete project | Project completed |
| 5 | `m7-05-completed-student.png` | STUDENT, `/student/projects` | After completion | Read-only completed project with history |
| 6 | `m7-06-graduated-blocked.png` | UNIVERSITY_ADMIN, New project dialog | Select a graduated student in a new term | Graduated student rejected (`STUDENT_GRADUATED`) |
