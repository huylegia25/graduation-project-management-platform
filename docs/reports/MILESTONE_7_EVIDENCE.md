# Milestone 7 Evidence: Project Evaluation and Completion

Milestone 7 is complete. PR #12 was squash-merged as `3dbbf3d32634336ac417682bbeff37f0a39541ea`. The agent verified the commit, fast-forwarded local `main`, and confirmed that both GitHub Vercel Preview deployment statuses were successful on PR head `7a1c738`. The owner confirmed Production verification under Option A and captured the seven screenshots listed below. The Development migration and prior verification runs are recorded in this file. A full rerun on the squash commit was outside Milestone 7 verification. Decisions D-033 to D-035 cover evaluation, completion, graduation and audit. [PR #12](https://github.com/huylegia25/graduation-project-management-platform/pull/12)

## 1. Requirements and use cases

| Use case | Actor | Result |
| --- | --- | --- |
| UC-1 Record official evaluation | UNIVERSITY_ADMIN | New append-only version (defense date, result, comments) |
| UC-2 Confirm completion | STUDENT (project member), LECTURER (supervisor) | One confirmation per user, only when the snapshot requires it |
| UC-3 Complete project | UNIVERSITY_ADMIN | Status `COMPLETED` when every snapshot requirement is met; otherwise 409 |
| UC-4 View completion state | STUDENT, LECTURER (members), UNIVERSITY_ADMIN (own university) | Requirements, evaluation history, confirmations |
| UC-5 Graduation restriction | System | All members who graduate keep sign-in, password change and authorized history access. Academic writes are blocked across terms. |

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
| `POST /projects/:id/completion/confirm` | 403 | 403 | supervisor only | active, eligible member only |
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

Graduation is derived from an existing project membership on a `COMPLETED` project. Completion graduates every member of a group. The existing eligibility checks cover registration submission, resubmission, group participation confirmation, approval and direct creation. Approval and direct creation validate every member.

Graduated students retain authorized project, registration, report, document and evaluation history. Existing projects in other terms keep their current status. Registration withdrawal, invitation responses, report submissions and revisions, document uploads and new versions, and completion confirmations are read-only for the graduated student. Student writes share the same student row lock as project completion, so the write rechecks eligibility in its transaction. Account operations retain their original authorization rules.

## 8. Local verification

### Original implementation results (2026-12-19)

| Check | Result |
| --- | --- |
| API `npm run lint` (oxlint type-aware) | passed |
| API `npm test` | 18 files, 179 tests passed |
| API `npm run test:e2e` | 2 files, 23 tests passed |
| API `npm run test:db` (disposable PostgreSQL, includes migration replay with the 9 migrations) | full run passed (all 15 files) after the new test was fixed; no existing test broke. It was not rerun after later formatting-only edits to `completion.db-spec.ts` and the web changes. |
| `prisma validate`, API `npm run build` | passed |
| Web `npm run lint`, `npm test` (130), `npm run build` | passed |

New tests: `test/completion-rules.spec.ts` (3) and `test/db/completion.db-spec.ts` (4: requirement gating with evaluation versions, duplicate confirmation, tenant and role denial, read-only afterwards, audit entries, trigger blocking reopen; snapshot-driven rules incl. disabled PROJECT_COMPLETION; cancelled projects; group graduation).

### Original browser run (real UI against the local disposable API, synthetic accounts)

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

### Local handoff verification (2026-12-19)

| Check | Observed result |
| --- | --- |
| API `npm run prisma:validate`, `npm run build`, `npm run lint`, Prettier check on changed API files | Passed |
| API `npm run test:db -- test/db/completion.db-spec.ts test/db/projects-group.db-spec.ts test/db/activities.db-spec.ts` | 31 passed across 3 files on disposable PostgreSQL |
| API `npm run test:e2e` | 23 passed |
| API `npm test` | 178 passed, 1 failed in the unchanged Windows terminal-prompt Backspace test |
| Web `npm run lint`, `npm test`, `npm run build` | Passed, including 130 tests. Vite reported a bundle over 500 kB. |

The focused integration test completes a group through the application API and verifies both members. It checks registration in an online-enabled term, resubmission, invitation responses, withdrawal, staff approval of a previously confirmed member, direct creation with a graduated member, report and document write denial, and confirmation denial in a different active project. It reads project status, evaluation, report history, document metadata and the authorized download.

### Chrome smoke test (disposable API, Vite, synthetic accounts)

- `admin.a@example.test` opened the group project, saw the unmet-evaluation error, recorded the evaluation and completed the project. The existing dialog showed the completed banner and completion metadata immediately. Cancel project, Record evaluation and Complete project were no longer present.
- `student.a2@example.test` signed in after completion. New registration was disabled, the completed project and evaluation remained visible, and the other active project showed the graduation notice and its report, document, download control and evaluation without student write controls.
- Direct API checks on the same disposable environment returned `409 STUDENT_GRADUATED` for both group members in a separate term with Topic Registration enabled. The second member subsequently changed their password and signed in with the new password. The authorized document download was exercised in the integration suite.

## 9. Development verification and known limitations

On 2026-12-19, the owner authorized and the agent applied `20261224120000_project_evaluation_and_completion` to Supabase Development.

| Check | Observed result |
| --- | --- |
| Target | Masked project `bmyr?dsbp`. The migration and runtime poolers and configured Supabase project matched. The migration connected with the session pooler on port 5432. |
| Before deployment | Eight completed migrations matched local names and checksums. `20261223120000_progress_reports_and_final_documents` was the latest applied migration. `prisma migrate status` listed only the Milestone 7 migration as pending. |
| Deployment | `prisma migrate deploy` exited 0 and applied the Milestone 7 migration. |
| Migration and schema status | Nine completed migrations with matching checksums. `prisma migrate status` exited 0. `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` exited 0 with an empty diff. |
| Database catalog | All three new tables exist with RLS enabled. Verified 13 validated constraints, four enabled triggers and two valid added indexes. No public or Data API table grants appeared on the new tables, and each new table contained zero rows. |

The four triggers are `projects_completed_guard_trg`, `project_evaluations_immutable_trg`, `project_completion_confirmations_immutable_trg` and `audit_logs_immutable_trg`. Production stays on Option A. No hosted accounts or academic records were seeded. Existing storage configuration remains in place.

The Windows Backspace test was rerun once in isolation with `npm exec -- vitest run src/database/bootstrap/terminal-prompt.spec.ts -t "does not echo secrets, honours backspace, and ends on Enter"`. Node.js 24.24.0 and Vitest 4.1.12 reported one failure and five skipped cases. The synthetic input `xyz\u007f\u007fq\r` returned `xyz\u007f\u007fq` instead of `xq` at line 95. The terminal-prompt implementation and test are identical to the Milestone 6 baseline `f0d1f1e`. The full suite was not rerun during deployment preparation.

Graduation leaves other projects in their current status for University Admin cleanup. Audit events are stored in the API transaction. Notifications and an audit-log interface remain deferred.

## 10. Screenshot checklist

Launch the disposable API from `apps/api` with `npm run local:integration` after `npm run build`. Read the synthetic passwords from the temporary credentials file printed by the launcher. Start Vite from `apps/web` with `VITE_API_BASE_URL=http://127.0.0.1:3100`, host `127.0.0.1` and port `5173`. Capture the browser content only.

Prepare a group project for `student.a@example.test` and `student.a2@example.test`, supervised by `lecturer.a@example.test`. Publish a workflow requiring evaluation and both confirmations. If reporting and final documents are enabled, first submit and approve the report and document. Before completing the group, prepare a second project for the same students in another term with report, document and evaluation history, and publish a third term with Topic Registration enabled.

| File | Account and route | Preparation |
| --- | --- | --- |
| `m7-01-requirements-unmet.png` | `admin.a@example.test` ? `/university/projects` | Confirm all group members and the supervisor, then press Complete project before recording evaluation. |
| `m7-02-evaluation-recorded.png` | `admin.a@example.test` ? `/university/projects` | Record evaluation and show version 1 in the project dialog. |
| `m7-03-confirmations.png` | `lecturer.a@example.test` ? `/lecturer/projects` | Open the project and show confirmation rows for both students and the supervisor. |
| `m7-04-completed-admin.png` | `admin.a@example.test` ? `/university/projects` | Press Complete project after the requirements are met. Capture the same dialog with its completed banner and Close action. |
| `m7-05-completed-student.png` | `student.a@example.test` ? `/student/projects` | Open the completed group project and show the read-only banner and evaluation. |
| `m7-06-graduated-blocked.png` | `student.a2@example.test` ? `/student/registrations` | Show the graduation notice and disabled New registration after completing the group project. |
| `m7-07-active-project-history.png` | `student.a2@example.test` ? `/student/projects` | Open the second project and show the graduation notice and visible history alongside its active status. |
