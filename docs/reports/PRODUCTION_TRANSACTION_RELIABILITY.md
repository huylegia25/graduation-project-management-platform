# Production transaction reliability

Draft PR #19 is based on PR #18 squash commit `2f85a0e`. The evidence below comes from the authorized `PR18-SMOKE` run on December 23, 2026, Vercel read-only invocation data and disposable PostgreSQL tests.

## Observed Production failures

| Operation | Invocation timestamp (UTC) | HTTP | Function duration |
| --- | --- | --- | --- |
| Registration approval (winner) | 07:41:43.637 | 200 | 8,549 ms |
| Competing registration review | 07:41:43.764 | 500 | 2,341 ms |
| Competing direct project creation | 07:41:43.776 | 500 | 2,549 ms |
| First eligible student completion confirmation | 07:47:18.085 | 500 | 5,685 ms |

The concurrency window contained two Prisma `P2028` errors. Only one active project persisted for the shared student. One registration was approved and its rival remained pending. The two review callers were a Lecturer and a University Admin. The sanitized records do not identify which role won. The short losing invocation durations are consistent with Prisma's 2,000 ms transaction-start limit while another transaction occupies the connection. The deployed adapter uses a one-connection pool per instance and 3,000 ms connection and statement limits. The available Production records expose invocation duration only. Per-request connection wait, row-lock wait, SQL statement durations, transaction duration and instance colocation could not be recovered. The student confirmation returned 500 without persisting a confirmation and succeeded on a controlled retry. No Prisma code was recovered for the specific confirmation request.

## Lock order and local reproduction

- Registration approval locks the tenant's registration request first, reads its current members and pinned workflow, checks authorization and term, and locks all confirmed student rows in UUID order. Direct creation validates the term, published workflow and supervisors before locking the requested student rows in the same order. Eligibility is read in a separate statement after locking under PostgreSQL Read Committed, so the losing operation can see the committed winning project across terms. Creation, assignments, snapshot, registration event, audit and notices remain in their respective original transaction.
- On the baseline, independent API instances reproduced 200/500/500 when the winner slept for 2.6 seconds at project insert and again at notification insert. These delays hold its student locks for at least 5.2 seconds and keep the individual winning statements below the adapter's three-second limit. A separate local test occupies the single connection for more than 2 seconds and observes `P2028` before the callback starts. These tests distinguish row-lock contention across instances from transaction-start contention in one instance.
- Completion confirmation takes the project lock, then takes the actor's student row lock for student confirmations. The baseline reproduced 500 with `P2028` when confirmation insertion and audit insertion each took 2.6 seconds. The existing five-second default expired even though both statements fit the per-query limit. This establishes a local failure mode consistent with the Production timing. The specific Production confirmation failure remains unclassified.

## Changes and boundaries

Creation and approval use explicit, nonblocking registration and student row lock acquisition. The application releases the transaction and connection before retrying an explicit PostgreSQL `55P03` lock rejection or a Prisma transaction-start timeout that happened before the callback ran. Retries start within a 12-second window, with bounded backoff and a maximum start wait of 2 seconds per attempt. Each running creation or approval transaction has a 15-second budget. A committed eligibility conflict returns its existing 409 code. Unresolved startup or lock contention returns 503 when the retry window expires. An execution-phase `P2028` is propagated without automatic replay.

The eligibility check combines graduation history, active projects and applicable registration claims in one scoped statement after the student locks. Direct creation also validates the supervisors together. Confirmation reads only the applicable work, the existence of an official evaluation, and the actor's confirmation state inside its transaction. It removes the full completion view and repeated membership and graduation reads from the write path. The confirmation and its audit remain atomic with a 15-second transaction budget. A failed attempt creates no confirmation, audit or notice, and the existing duplicate confirmation conflict still applies. The PR #15 project-completion budget and PR #17 registration-review budget remain in place.

There is no Prisma schema, migration, global pool configuration or academic rule change. The seven-day schedule remains inactive. Historical records need no updates.

## Production retest after separate approval

1. Confirm the API and Web releases match the approved commit and the reporting cutover remains inactive. Use only separately approved records inside the existing `PR18-SMOKE` tenants. Existing defense data may be checked read-only.
2. Prepare two pending approvals in different overlapping terms with a shared confirmed student and a competing eligible direct-creation term. Start all three operations together. Repeat with a group that has two shared students in opposing input order. Record sanitized HTTP statuses, conflict codes, invocation durations and timestamps. Expect one approval and two eligibility conflicts when the approval wins. If direct creation is eligible and wins, expect its normal 201 and two conflicts. Confirm exactly one active project per shared student, one snapshot, and exactly the appropriate audit and notices for the winner. Confirm unsuccessful operations create no project or approval evidence.
3. For a new synthetic project, satisfy applicable reporting, document and evaluation prerequisites, let the lecturer confirm, and submit the eligible student's confirmation once. Expect 200 and exactly one confirmation and audit for the student, with no confirmation notice. Verify a duplicate request returns its existing conflict. After any timeout, read persisted state before retrying. Check that University Admin completion still succeeds when all requirements are met.
4. Verify read-only access to authorized historical projects, registrations, progress reports, evaluations and private documents. Confirm cross-tenant access is denied. Capture request correlation and database wait telemetry if another 5xx occurs. Approval and any Production retest writes require separate authorization.
