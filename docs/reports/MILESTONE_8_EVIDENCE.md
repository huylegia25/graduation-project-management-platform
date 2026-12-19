# Milestone 8 evidence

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

## Known limitations and hosted status

- The inbox refreshes when the dashboard opens or an item is acknowledged. Delivery is in-app. Existing academic records and previously captured screenshots are historical evidence.
- Production remains on Option A. Hosted Preview migration, private storage wiring and browser verification of the final release are pending owner approval. The [demo guide](DEMO_GUIDE.md) records the minimum setup and rollback.

## Prioritized screenshot checklist

1. Student dashboard showing the real project/registration totals and unread notices from an approved group registration and activity reviews. Capture the acknowledged state if a second image is useful.
2. University Admin dashboard showing accounts, terms, registrations and projects for the synthetic university. Capture lecturer and Platform Admin dashboards if space allows.
3. M8 Swagger showing the two inbox endpoints and the notification response. Reuse the owner-captured M3–M7 screenshots for the existing project journey.
