# Production registration review hotfix

## Incident and diagnosis

On 2026-12-21 at 13:58:07 UTC, the owner reported that lecturer approval through `POST /api/v1/registrations/{id}/review` returned HTTP 500 in roughly 6–7 seconds. The registration was pending after revision and resubmission and had two confirmed students.

A read-only query of Vercel Production runtime logs found `PrismaClientKnownRequestError` with code `P2028` on that route at `13:58:07.944Z`. The same route logged `P2028` at `13:57:30.013Z` and `13:57:44.778Z`. The logs exposed the error code. They did not identify the slowest SQL statement or quantify pooler latency.

On the PR #16 baseline (`e5064f2`), the integration test submitted a two-student group, confirmed the invitation, requested a revision and resubmitted the registration. It then attempted approval over HTTP against disposable PostgreSQL. Two statement-level triggers added 2.6 seconds apiece to the project and notification inserts. Their combined 5.2 seconds exceeded Prisma's default five-second interactive transaction budget while each delay fit within the three-second per-query budget. The API logged `P2028` and returned 500. The two-student revision sequence is a reproduced scenario. The timeout applies to any review that exhausts the transaction budget. [Prisma ORM v7 transaction options](https://www.prisma.io/docs/orm/v7/prisma-client/queries/transactions#interactive-transactions)

PR #15 (`348d305`) addressed the same transaction-budget failure mode on project completion with a 15-second limit scoped to that operation. The registration hotfix uses the same limit for review and removes the definition display-name lookup from the shared workflow snapshot-source query. Approval writes one `REGISTRATION_APPROVED` audit row keyed by the request ID with its project ID in the details. Authorization, tenant-scoped locks, eligibility, assignments, the pinned snapshot, request history, the audit row and notifications remain within one atomic approval.

## Interactive transaction audit

| Area | Findings and disposition |
| --- | --- |
| Registration submit, resubmit, respond and withdraw | Default five-second budget. Submit and resubmit combine several checks, including student locks and eligibility reads. Respond and withdraw are shorter but can wait on the same rows. The snapshot-source optimization also reduces the work for submit and resubmit. |
| Direct project creation and cancellation | Default budget. Direct creation has a lookup per supervisor, student eligibility checks and a snapshot write. It benefits from the lighter snapshot-source query and is the closest follow-up candidate. Cancellation locks the project and writes its transition, audit and notifications. |
| Progress report submit/review and document upload/review | Default budget. Each performs membership or snapshot checks, locking and multiple database operations. Document storage I/O sits outside the transaction. Review notifications add a project-recipient lookup and bulk insert. |
| Evaluation, completion confirmation and completion | Evaluation and confirmation retain the default. Confirmation includes a multi-relation eligibility read. Completion already has its 15-second budget from PR #15. |
| Workflow draft save and publish | Default budget. Multiple configuration reads and writes share a transaction. Draft components are already written in bulk. |
| University creation and activation, account creation, activation and password reset | Default budget. University deactivation revokes session families in a serial loop per user, making it the clearest size-dependent risk. Account changes operate on a single user. A separate change should verify revocation behavior under concurrency before batching the university path. |
| Password change and refresh-token store | Existing 10-second execution budget and five-second acquisition limit. Session locking and revocation are part of those transactions. |
| Bootstrap, seed and notification list | The operator-only bootstrap and seed transactions already have a 30-second execution budget. The notification list uses Prisma's array transaction API. |

The audit covered 23 interactive request-side call sites. The hotfix applies the longer budget only to the reproduced path. Other operations should have their own timing measurements before increasing lock lifetimes.

## Verification scope

The hosted investigation used read-only Vercel logs. The approval and failure injection used synthetic accounts and disposable loopback PostgreSQL. No hosted registration was replayed. No hosted environment variables, schema changes or migrations are required for the patch. Production rollout and any state-changing hosted retest require owner approval.

| Local check from `apps/api` | Result |
| --- | --- |
| `npm run test:db -- projects-group -t 'database latency'` on the unpatched API | Reproduced HTTP 500 and `P2028`. |
| `node node_modules/vitest/vitest.mjs run --config vitest.config.db.ts projects-group --bail 1` | 15 passed. Approval succeeded under the injected delay and retained both students, the supervisor and the original workflow version after a later publication. A failure during notification insertion rolled back all approval writes. Two concurrent retries returned 200 and 409 and left exactly one project, one approval audit row and two student notices. |
| `npm run build` | Passed Prisma client generation and Nest build. |
| Oxlint type-aware and Prettier on the changed TypeScript files | Passed. |
| `npm run prisma:validate` | Passed with Prisma 7.10.1. |
| `node node_modules/vitest/vitest.mjs run --config vitest.config.e2e.ts` | 23 passed. |
| `node node_modules/vitest/vitest.mjs run` | 200 passed. The known Windows Backspace test in `terminal-prompt.spec.ts` failed. [Prior Windows test evidence](MILESTONE_8_EVIDENCE.md) |
