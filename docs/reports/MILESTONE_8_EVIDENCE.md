# Milestone 8 evidence

## Closure

**COMPLETED**, 2026-12-19. PR #13 was squash-merged as `5c23645c81a9b287c20dfea11654b1dc6df8cae5`. The agent verified the single new commit and matching feature-branch tree, then fast-forwarded local `main`. The owner captured, reviewed and accepted all six screenshots listed below and confirmed successful Vercel Production deployments for the web and API. The screenshot names are the agreed evidence labels and the files remain in the owner's collection. Production uses Option A and hosted functional end-to-end verification remains pending.

## Requirements and use cases

The roadmap in [AGENTS.md](../../AGENTS.md) calls for role dashboards, functional and tenant-isolation tests, representative university configurations, and final API and user documentation. Sections 7G and 8 also require in-app notifications, deferred from Milestone 7.

| Role | Dashboard and use case |
| --- | --- |
| Platform Admin | Counts and opens universities. The Universities page also manages their University Administrators. |
| University Admin | Counts and opens university accounts, terms, registrations and projects. |
| Lecturer | Counts and opens assigned registrations and supervised projects. Receives notices of project assignment through approval, cancellation and completion when applicable. |
| Student | Counts and opens personal registrations and projects, including authorized historical records. Receives group invitations, registration decisions and withdrawal updates, progress-report and document decisions, and project cancellation and completion notices. |

Each card reuses the total from the same authorized API as its destination. The inbox supports paging, an unread indicator and per-item acknowledgement. It uses the authenticated recipient and tenant from the server on every request. A notification is written inside the same transaction as its triggering event. Feedback, evaluations and file contents remain in their original protected views. A graduated student's ability to acknowledge a personal notice does not alter their academic permissions. Existing audit events remain in `audit_logs` under D-035.

## Database and API

The additive migration `20261225120000_create_notifications` creates a UUID-keyed table with a composite recipient/tenant foreign key, RLS, revoked Data API grants and a recipient-ordered index. New notices start with `read_at = NULL`. See the [ERD](../database/ERD.md#milestone-8-addition--notifications).

| Method and path | Behavior |
| --- | --- |
| `GET /api/v1/notifications?page=1` | Bearer-authenticated academic account. Returns `items`, `total`, `page` and `pageSize`. The ten-item pages are ordered by creation time and ID, newest first. Items contain `id`, `subject`, `message`, `createdAt` and nullable `readAt`. Responses are private and non-cacheable. |
| `POST /api/v1/notifications/{id}/read` | Returns 204 for the recipient, including repeated acknowledgement. An unknown or inaccessible UUID returns 404. A malformed UUID or invalid paging parameter returns 400 on the relevant endpoint. |

Both endpoints require sign-in and an account past mandatory password change. Platform Admin has platform-level dashboard access and receives 403 on this university inbox API. See [API and demo guide](DEMO_GUIDE.md).

```mermaid
sequenceDiagram
    actor Reviewer
    participant API as NestJS API
    participant DB as PostgreSQL
    actor Student
    Reviewer->>API: Review a submitted report
    API->>API: Check tenant, assignment and snapshot
    API->>DB: Commit review, status and recipient notices together
    Student->>API: Open dashboard inbox
    API->>DB: Read by signed-in university and recipient
    API-->>Student: Outcome with unread indicator
    Student->>API: Mark notification as read
    API->>DB: Set read timestamp for this recipient
```

## Local verification

Windows, Node.js 24.24.0 and disposable PostgreSQL. The representative API scenario provisions the university and academic accounts through public application entry points after authenticating the seeded Platform Admin. It creates a term and publishes a workflow, invites and confirms the second group member, approves the topic, submits and reviews a weekly report and private PDF, records an evaluation, collects confirmations and completes the project. The finished project and authorized download remain readable. A new registration in another term returns `STUDENT_GRADUATED`.

The same scenario checks the invitation, review and completion notices, idempotent read, bad paging, authentication, Platform Admin role denial, and 404 for reading a notification from a different recipient within the same university or from a different university. It also checks cross-university document download denial. Existing targeted tests cover BIWEEKLY, disabled components, immutable snapshots, group withdrawal and cancellation alongside prior evidence for direct creation with online registration disabled.

| Command or check | Result |
| --- | --- |
| API `npm run build`, `npm run lint`, `npm run prisma:validate` | Passed. Includes the API compile and type-aware lint. |
| API `npm test` | 178 passed, 1 failed. The pre-existing Windows terminal-prompt Backspace test expected `xq` and received the synthetic DEL keystrokes literally. |
| API `npm run test:e2e` | 23 passed. |
| API `npm run test:db -- test/db/completion.db-spec.ts test/db/activities.db-spec.ts test/db/projects-group.db-spec.ts test/db/migrations.db-spec.ts` | 43 passed. Includes the new representative scenario and a fresh Prisma deployment of all ten migrations. |
| Web `npm run build`, `npm run lint`, `npm test` | TypeScript, Vite build, ESLint and all 131 tests passed. The new dashboard test checks the total and the read-state update. Vite emitted the existing bundle-size warning. |
| API `npm run local:integration` and `npm run local:integration:stop` | The compiled API's health, database health, OpenAPI routes, synthetic student sign-in, empty inbox and exact local Web CORS origin passed. Temporary launcher data was removed. |
| `git diff --check` | Passed. |

API e2e and database integration required permission for local sockets and the embedded PostgreSQL process. The restricted run failed at environment setup. The successful retry used the same tests. The first launcher smoke command sent the wrong JSON shape for sign-in. The retry selected the individual synthetic account and passed. The new dashboard UI was exercised with React Testing Library. The full journey above is an HTTP integration run; its browser walkthrough and screenshots remain separate owner evidence.

## Chrome walkthrough after owner acceptance

Passed in headless Google Chrome with the disposable PostgreSQL launcher and actual React/Vite and NestJS apps. The launcher supplied synthetic accounts. The term, workflow and initial group registration were prepared through the disposable API. Browser actions and assertions then followed the same accounts and routes as the screenshot checklist.

| Sequence | Observed result |
| --- | --- |
| Role dashboards | Platform Admin opened Universities. University Admin opened Academic terms and saw the demo term. Lecturer and student opened the assigned or personal registration and project lists from dashboard cards. Each dashboard settled with its authorized totals. |
| Invitation and isolation | The invited student saw the unread group invitation, acknowledged it, and saw the same message with its unread indicator removed. An API read verified the stored timestamp. A nonrecipient in the same university and a student in another university each saw an empty inbox and received HTTP 404 when the browser tried to acknowledge that invitation ID under their own session. |
| Registration and reviews | The invited student confirmed membership and the lecturer approved the registration. The representative saw the approval notice, then submitted a report and a synthetic PDF. The lecturer approved both in the project dialog. The second student saw both review notices. |
| Completion and history | Both students and the supervisor confirmed completion. University Admin recorded the evaluation and completed the project. The second student saw the completion notice and evaluation, downloaded the byte-identical PDF and saw a disabled New registration action. The disposable API returned `409 STUDENT_GRADUATED` for a separate term. |

The browser harness was temporary and cleaned up with the PostgreSQL instance. The follow-up changes documentation only. The earlier automated verification and known Windows Backspace failure remain the recorded regression baseline.

## Known limitations and hosted status

- The inbox refreshes when the dashboard opens or an item is acknowledged. Delivery is in-app. Existing academic records and previously captured screenshots are historical evidence.
- Production is on Option A. Hosted application smoke tests require working browser access to both Vercel projects and approval to use synthetic hosted accounts and files. The [demo guide](DEMO_GUIDE.md) compares protected Preview and a public deployment with isolated data.

## Supabase Development migration

The owner authorized `20261225120000_create_notifications` for the existing Development project. `DIRECT_URL` matched the previously verified masked project reference `bmyr…dsbp` and the runtime project. Prisma used the session pooler on port 5432.

| Order | Verification | Result |
| --- | --- | --- |
| 1 | Read migration history and run `prisma migrate status` | Nine completed migrations with matching names and checksums. Only the M8 migration was pending. The notifications table was absent. |
| 2 | `prisma migrate deploy` | Exit 0 and the M8 migration applied. |
| 3 | `prisma migrate status` and `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | Both exited 0. Ten migrations finished with matching checksums and the schema diff was empty. |
| 4 | PostgreSQL catalog and row count | Validated primary key and composite recipient/university FK with restricted update and delete. The primary key index and recipient-ordered index are valid. RLS is enabled with zero policies. No table grants to PUBLIC or the checked Data API roles. Zero notification records. |

## Owner-captured and accepted screenshots

Use the disposable launcher and the fixture accounts below. As University Admin, create `M8 Demo Term` and publish Topic Registration with lecturer approval, weekly reporting with late submissions allowed, PDF submission and completion with evaluation and both confirmation roles. As `student.a@example.test`, create `M8 Library Thesis` with `student.a2@example.test` as a member and `lecturer.a@example.test` as preferred lecturer. Capture the browser area with synthetic data only.

| Order and filename | Account and route | Preparation and expected visible result |
| --- | --- | --- |
| 1. `m8-01-platform-dashboard.png` | `platform.admin@example.test` at `/platform` | Use launcher defaults. Show the Platform Administrator heading and Universities total and link. |
| 2. `m8-02-university-dashboard.png` | `admin.a@example.test` at `/university` | Publish the demo term. Show scoped account, term, registration and project totals. |
| 3. `m8-03-student-invite-unread.png` | `student.a2@example.test` at `/student` | Open after the representative submits. Show `M8 Library Thesis`, the invitation, **Unread** and **Mark as read**. |
| 4. `m8-04-student-invite-read.png` | `student.a2@example.test` at `/student` | Mark the invitation read. Show the same message with the unread badge and read action cleared. |
| 5. `m8-05-lecturer-dashboard.png` | `lecturer.a@example.test` at `/lecturer` | Have the member confirm and the lecturer approve. Show the Assigned registrations and Supervised projects totals and links. |
| 6. `m8-06-student-review-and-completion.png` | `student.a2@example.test` at `/student` | Approve both submissions, record evaluation, obtain confirmations and complete the project. Show report approval, document approval and completion notices. |

Use images 3, 4 and 6 for notification evidence and the verification record for tenant isolation. The owner's Milestone 3–7 screenshots cover the earlier workflows.
