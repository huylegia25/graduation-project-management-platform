# Milestone 6 Evidence: Workflow Execution (progress reports and final documents)

Status: implemented locally on `feature/milestone-6-workflow-execution`, not pushed. The migration is not applied to any hosted database. Production is unchanged (Option A).

## 1. Implemented requirements and use cases

| ID | Use case | Actor |
|---|---|---|
| UC-M6-1 | Submit a progress report for a reporting period | Student (active project member) |
| UC-M6-2 | Resubmit a report after a revision request | Student |
| UC-M6-3 | Approve or request revision of a report with feedback | Supervising lecturer |
| UC-M6-4 | Upload a final document version (PDF, DOC, DOCX) | Student |
| UC-M6-5 | Review a document (approve or request revision) | Supervising lecturer |
| UC-M6-6 | Download a document; list reports and documents | Student, supervisor, University Admin (read-only) |

Out of scope and deferred: project completion, evaluation, notifications (Milestone 7 per AGENTS.md and OQ-019). The graduation restriction (D-028) is preserved and tested with a project set to COMPLETED via SQL.

## 2. Business rules and permissions

| Rule | Behavior |
|---|---|
| Source of settings | Only the project's immutable workflow snapshot (not the latest published configuration) |
| PROGRESS_REPORTING settings | `frequency` (WEEKLY/BIWEEKLY), `dueDayOfWeek`, `allowLateSubmission` (no new fields invented) |
| FINAL_DOCUMENT_SUBMISSION settings | `allowedFileTypes`, `maxFileSizeMiB` |
| Schedule (OQ-017 defaults) | UTC+07:00; period 1 starts on the snapshot creation date; 7 or 14 day periods; due at end of the due weekday in the period; one report per period; future periods rejected; late first submission rejected unless allowed (then flagged late); revisions are not flagged late |
| Resubmission | Only after REVISION_REQUESTED; each submission is a new immutable version |
| Document versions | One logical document per project; new upload only if none exists or the latest is REVISION_REQUESTED |
| Revision feedback | Required for REQUEST_REVISION |
| Disabled component | 409 `COMPONENT_DISABLED` on every endpoint of that component |
| Read-only | CANCELLED and COMPLETED projects and CLOSED terms reject mutations (409); reads remain |
| Check order | 404 no access -> 409 disabled -> 409 read-only -> role/membership -> business rules |

| Role | List / download | Submit / upload | Review |
|---|---|---|---|
| STUDENT (active member, individual or group) | yes | yes | no |
| LECTURER (supervisor of that project only) | yes | no | yes |
| UNIVERSITY_ADMIN (same university) | yes | no (403) | no |
| PLATFORM_ADMIN | no (404) | no | no |
| Other university / non-member / non-supervisor | no (404) | no | no |

## 3. Workflow snapshot enforcement

Services load `project_workflow_component_snapshots` for the project and read `enabled` and `settings` from them. The term configuration tables are never consulted at execution time. Test "snapshot pinning" publishes a new configuration (different frequency, types and limit) after project creation and verifies that the existing project keeps its original behavior.

## 4. Database design

Migration `20261223120000_progress_reports_and_final_documents` (additive). Append-only and no-delete triggers, RLS enabled, privileges revoked from API roles (same pattern as earlier milestones).

```mermaid
erDiagram
  projects ||--o{ progress_reports : has
  progress_reports ||--|{ progress_report_versions : versions
  progress_report_versions ||--o| progress_report_reviews : reviewed_by
  projects ||--o{ project_documents : has
  project_documents ||--o{ project_document_reviews : reviewed_by
  users ||--o{ progress_report_versions : submits
  users ||--o{ progress_report_reviews : reviews
  users ||--o{ project_documents : uploads
  users ||--o{ project_document_reviews : reviews
  progress_reports {
    uuid id PK
    uuid project_id FK
    uuid university_id
    uuid academic_term_id
    int period_number "unique with project_id"
    timestamptz period_start
    timestamptz period_end
    timestamptz due_at
    submission_status status
    int current_version
  }
  progress_report_versions {
    uuid report_id PK
    int version_number PK
    text content
    uuid submitted_by_id FK
    bool is_late
    timestamptz submitted_at
  }
  progress_report_reviews {
    uuid id PK
    uuid report_id
    int version_number "unique with report_id"
    uuid reviewer_id FK
    review_decision decision
    text feedback
  }
  project_documents {
    uuid id PK
    uuid project_id FK
    int version_number "unique with project_id"
    text original_filename
    document_file_type file_type
    int size_bytes
    text sha256
    text storage_key
    uuid uploaded_by_id FK
    submission_status status
  }
  project_document_reviews {
    uuid id PK
    uuid document_id FK
    uuid reviewer_id FK
    review_decision decision
    text feedback
  }
```

Enums: `submission_status` (SUBMITTED, REVISION_REQUESTED, APPROVED), `review_decision` (APPROVED, REVISION_REQUESTED in the database; the API accepts APPROVE / REQUEST_REVISION), `document_file_type` (PDF, DOC, DOCX).

## 5. API summary (`/api/v1/projects/:projectId`)

| Method | Path | Notes |
|---|---|---|
| GET | `/progress-reports` | Periods (last 60 plus any with a report), status, versions, reviews |
| POST | `/progress-reports` | `{periodNumber, content}` |
| POST | `/progress-reports/:reportId/review` | `{decision, feedback}` supervisor only |
| GET | `/documents` | Versions with reviews |
| POST | `/documents?filename=` | Raw `application/octet-stream` body; other content types get 415 |
| GET | `/documents/:id/download` | Attachment, `nosniff`, `no-store` |
| POST | `/documents/:id/review` | `{decision, feedback}` supervisor only |

Error codes added: component disabled, project read-only, period closed / not available, report/document state conflicts, file type/size/content errors, `STORAGE_NOT_CONFIGURED` (503).

## 6. Document storage architecture

```mermaid
sequenceDiagram
  participant S as Student UI
  participant A as NestJS API
  participant D as PostgreSQL
  participant F as Storage driver (local disk)
  S->>A: POST documents?filename (octet-stream)
  A->>D: load snapshot, membership, state
  A->>A: extension, size (streamed), magic bytes, sha256
  A->>F: write universityId/projectId/uuid
  A->>D: insert version row (transaction)
  Note over A,F: file removed if the transaction fails
  A-->>S: 201 version metadata
  S->>A: GET documents/:id/download
  A->>D: authorize (member / supervisor / admin)
  A->>F: read file
  A-->>S: attachment
```

Only the local driver (`DOCUMENT_STORAGE_DIR`) was implemented in the first M6 delivery. The follow-up added `SupabaseDocumentStorage` (private bucket `project-documents`, REST with the backend-only service key; no public URLs; no client-side signed uploads). Driver selection: local directory, else Supabase, else 503 (fail closed; never ephemeral local storage on Vercel). Effective upload limit = min(snapshot `maxFileSizeMiB`, environment limit); the environment limit defaults to 3 MiB with Supabase (below the Vercel body limit of about 4.5 MB), configurable with `DOCUMENT_MAX_UPLOAD_MIB`; the UI shows it and the API returns 413. Files are never public. The bucket must be created by the owner (README).

## 7. Diagrams

Report sequence:

```mermaid
sequenceDiagram
  actor St as Student
  actor L as Lecturer
  participant A as API
  participant D as DB
  St->>A: POST progress-reports (period, content)
  A->>D: read snapshot, compute schedule, insert report + version 1
  L->>A: POST review (REQUEST_REVISION, feedback)
  A->>D: insert review, status REVISION_REQUESTED
  St->>A: POST progress-reports (same period)
  A->>D: insert version 2, status SUBMITTED
  L->>A: POST review (APPROVE)
  A->>D: insert review, status APPROVED
```

Submission state (reports and documents):

```mermaid
stateDiagram-v2
  [*] --> SUBMITTED: submit / upload
  SUBMITTED --> APPROVED: lecturer approves
  SUBMITTED --> REVISION_REQUESTED: lecturer requests revision
  REVISION_REQUESTED --> SUBMITTED: student resubmits (new version)
  APPROVED --> [*]
```

Submission activity:

```mermaid
flowchart TD
  A[Request] --> B{Project visible to user?}
  B -- no --> N[404]
  B -- yes --> C{Component enabled in snapshot?}
  C -- no --> X[409 COMPONENT_DISABLED]
  C -- yes --> D{Project and term mutable?}
  D -- no --> R[409 read-only]
  D -- yes --> E{Role and membership OK?}
  E -- no --> F[403/404]
  E -- yes --> G{Schedule / file rules OK?}
  G -- no --> H[4xx business error]
  G -- yes --> I[Persist new version]
```

## 8. Actual verification results

Consolidated local run (disposable PostgreSQL, run once after the final code change):

| Check | Result |
|---|---|
| API oxlint (type-aware) | pass |
| API unit (`vitest run`) | 16 files, 170 tests pass (includes 4 schedule tests) |
| API e2e | 2 files, 23 tests pass |
| API database integration (`npm run test:db`) | 14 files, 205 tests pass (includes 13 new activity tests and replay of 8 migrations) |
| API build | pass |
| Web eslint | pass |
| Web vitest | 6 files, 130 tests pass (includes 2 new) |
| Web build | pass |

Total 528 tests in this run. New activity tests cover: submit/revise/approve flow; weekly and biweekly schedules with late and closed periods; snapshot pinning; disabled components; group membership; cross-tenant and outsider denial; admin read-only and PLATFORM_ADMIN denial; CANCELLED and COMPLETED read-only; append-only triggers; document upload/download bytes; type, size, magic-byte and content-type validation; storage-unconfigured 503; graduated-student restriction preserved.

Browser smoke test (Vite dev server + local API + disposable PostgreSQL, synthetic accounts, group project with two students and one supervisor, WEEKLY reporting, PDF/DOCX 5 MiB):

- Student: opened My project, View; saw snapshot, Progress reports and Final documents panels; submitted a report for period 1 (SUBMITTED); uploaded `thesis.pdf` (Version 1 SUBMITTED).
- Lecturer: opened Supervised projects, View; "Request revision" without feedback showed a required-feedback error; with feedback the report became REVISION REQUESTED and the review appeared in the history; Download created a PDF blob without an error (the browser download event was not observable in the integrated browser); document approved (Version 1 APPROVED, approver and time shown).
Follow-up verification (after owner acceptance), grouped by type:

| Type | What | Result |
|---|---|---|
| Automated (local) | `test/document-storage.spec.ts`: Supabase adapter (private-bucket URL, service key header only, no upsert, 404 on delete tolerated, unsafe keys rejected, no key leak in errors), driver selection and fail-closed, environment limit (3 MiB hosted default, override, local none), effective limit = min(snapshot, environment) | 6 pass |
| Automated (local) | `activities.db-spec` new test: environment limit 1 MiB below snapshot 5 MiB gives 413 and the API reports the effective rule; the snapshot is unchanged afterwards | 14 of 14 pass in the file |
| Automated (local) | API unit run, oxlint, API build; web projects tests, eslint, build | 176 pass; others pass |
| Hosted (Development database) | Migration applied; status up to date; diff datasource to schema: no difference; 5 tables with RLS, 3 enums, triggers and constraints present; 0 rows of new data | pass (agent-executed, owner-authorized) |
| Browser (local, disposable) | Student submitted report v1 and uploaded `thesis-v1.pdf`; lecturer opened the disabled-workflow project (no Progress or Documents panels) and the full project; lecturer downloaded the PDF (blob `application/pdf`, 193 bytes, starts with `%PDF-1.4`; the browser download event itself is not observable in the integrated browser); lecturer requested revisions with feedback on both; student resubmitted the report (Version 2, SUBMITTED, history kept) and uploaded `thesis-v2.pdf` (Version 2 SUBMITTED, Version 1 REVISION REQUESTED kept); UI showed "maximum size 2 MiB (this deployment temporarily limits uploads to 2 MiB; the project allows 5 MiB)" with the local environment limit set to 2 MiB; University Admin saw both versions with only Download and Cancel project (no inputs, no review or upload) and no activity panels for the disabled project | pass |
| Hosted (Preview) | API Preview with Supabase Storage bucket, hosted upload/download smoke test | NOT done (bucket not created; owner action) |
| Hosted (Preview deployments, latest commit `65505ac`) | Vercel status checks for both projects | Both "Deployment has completed" (success), checked 2026-12-19 via GitHub |
| Hosted (Development Storage) | Real smoke test through `SupabaseDocumentStorage` (built `dist`) with the local `.env` (2026-12-19): Supabase project ref matches the Development database ref (masked `bmyr...dsbp`); bucket `project-documents` exists with `public=false`; uploaded a 69-byte synthetic PDF under a random temporary key; downloaded it and the SHA-256 matched; the `/object/public/...` URL was rejected (HTTP 400); the object was deleted and the bucket listing is empty afterwards (the authenticated GET kept returning 200 for ~15 s after deletion, apparently cached, while the listing was already empty) | pass (adapter level; not through the deployed Preview API, which is behind Deployment Protection) |
| Owner-confirmed | M5 Production verification (earlier); acceptance of M6 results and decisions | confirmed by the owner in the instruction |
| Owner-captured screenshots | 8 screenshots (7 required + 1 extra progress-report approval) showing report submission, revision, resubmission, approval, document versioning, document approval, admin read-only access, upload limit and disabled workflow components | reported complete by the owner; the files are not stored in the repository and were not inspected by the agent |

Not exercised in the browser (automated tests only): completed-project restriction, cross-tenant denial.

## 9. Known limitations and deferred work

- Project completion, evaluation, notifications: Milestone 7.
- Hosted storage: the adapter is implemented but the Development bucket and Preview variables are not configured yet; Production storage is not configured. Hosted uploads are limited to 3 MiB (temporary). Larger files need direct signed uploads to private storage (not implemented). The snapshot limit (up to 50 MiB) still applies as an upper bound and existing snapshots are unchanged.
- A wrongly uploaded document cannot be replaced until the lecturer requests a revision (accepted by the owner).
- Production remains without auth/database (Option A); the migration is applied to Development only.
- The earlier 509 recorded Milestone 5 tests were not rerun individually; the 528 count is a full run before the follow-up.
## 10. Screenshot checklist (captured by the owner: 8 files, kept outside the repository)

Preparation (local, synthetic data): from `apps/api` run `npm run build`, then `npm run local:integration` (optionally set `DOCUMENT_MAX_UPLOAD_MIB=2` first to show the limit note); in `apps/web` run `npx vite --host 127.0.0.1 --port 5173` with `VITE_API_BASE_URL=http://127.0.0.1:3100`. Passwords are random per run, in the credentials file printed by the script. As `admin.a@example.test` (University Admin A, `/university/terms` then Projects): create two ACTIVE terms and publish a workflow for each: term FULL with PROGRESS_REPORTING (WEEKLY, due day 5, late allowed) and FINAL_DOCUMENT_SUBMISSION (PDF, DOCX, 5 MiB), term NONE with both components disabled. Create project "Full workflow project" (student `student.a@example.test`, supervisor `lecturer.a@example.test`) in FULL and "Disabled workflow project" (student `student.a3@example.test`, same supervisor) in NONE. Log in by typing credentials (a page reload signs out; navigate with the menu). Use a small valid PDF such as `thesis-v1.pdf`.

| Priority | Filename | Account / route | Preparation and steps | Suggested caption |
|---|---|---|---|---|
| 1 | `m6-01-student-progress-report.png` | `student.a`, `/student/projects`, View | Type report text, submit; capture the SUBMITTED period | Figure X. Student submitting a weekly progress report whose period and deadline come from the project workflow snapshot |
| 2 | `m6-02-lecturer-revision-feedback.png` | `lecturer.a`, `/lecturer/projects`, View | Enter feedback, Request revision on the report and on the document | Figure X. Supervising lecturer requesting revisions; review feedback is kept in the history |
| 3 | `m6-03-student-resubmission-history.png` | `student.a`, `/student/projects`, View | Resubmit the report and upload `thesis-v2.pdf`; capture Version 1 (revision requested) and Version 2 (submitted) | Figure X. Resubmission preserves earlier report and document versions with review history |
| 4 | `m6-04-document-limit-note.png` | `student.a`, `/student/projects`, View | Start the API with `DOCUMENT_MAX_UPLOAD_MIB=2`; capture the Final documents header | Figure X. The UI states the effective upload limit (deployment limit below the snapshot limit) |
| 5 | `m6-05-lecturer-document-approval.png` | `lecturer.a`, `/lecturer/projects`, View | Approve the latest document version; capture APPROVED with approver | Figure X. Supervisor approving a final document version |
| 6 | `m6-06-admin-readonly-activities.png` | `admin.a`, `/university/projects`, View "Full workflow project" | Capture the panels showing only Download buttons | Figure X. University Administrator read-only view of project activities |
| 7 | `m6-07-disabled-components.png` | `admin.a` or `lecturer.a`, project list, View "Disabled workflow project" | Capture the snapshot table with both components "No" and no activity panels | Figure X. Components disabled in the project snapshot expose no progress or document functionality |
| 8 | `m6-08-dev-migration-status.png` (optional) | Terminal, `apps/api` | `npx prisma migrate status` (mask the host) | Figure X. Migration status after applying the Milestone 6 migration to the Development database |