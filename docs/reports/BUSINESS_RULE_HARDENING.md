# PR #18 revised business rules

The owner superseded the earlier broad PR #18 scope. PR #17 (`1845590`) is the accepted baseline. This document describes the revised draft and replaces the earlier technical proposal.

## Retained and implemented

- Direct creation checks every proposed student for a confirmed unresolved registration across terms. New registration checks that condition for the representative. PENDING and REVISION_REQUESTED requests are unresolved. Terminal requests release their eligibility claims.
- Direct and registration-based project creation check all members for an existing IN_PROGRESS project across terms. Issuing and accepting group invitations also check that condition. Existing same-term claims, tenant checks, graduation restrictions and student row locking remain. The approved registration is excluded from its own transition check.
- University Admin evaluation requires applicable approved progress reports and an approved latest final document, without waiting for confirmations. Student and lecturer confirmations independently require the same work and an official evaluation when the project's snapshot requires one. The API returns reasons for unavailable actions. Evaluation text, version history and the original defense-date validation remain.
- Reports required for completion need at least one submitted report, and all submitted reports must be approved under the existing progress component policy. Other missed periods do not independently block completion. The applicable final document, evaluation and individual confirmations still apply. Completion can occur before the term end under the original term-status rules.
- A new, currently inactive schedule uses term-anchored weekly or biweekly blocks. It exposes deadlines within the inclusive term window only when the deadline's UTC+07:00 date is at least seven calendar days after the persisted project creation date. It uses the existing last matching ISO weekday rule. Stored periods, deadlines and revision history remain authoritative.

## Reverted scope

Term overlap remains permitted. The original date validation, creation, activation, registration and project creation rules return. The proposed prohibition on completion before term end, mandatory coverage of every scheduled period, global unresolved membership claims for all invitation actions, additional defense-date rules and unrelated document or UI changes were removed. No structured evaluation outcomes, automatic grading, cancellation, graduation or new lifecycle states were added.

The PR #17 index `registration_members_active_student_term_key` remains unique on `(student_id, academic_term_id)` with the predicate `WHERE is_active`. The migration proposing a narrower invitation index has been removed.

## Migration verification and removal gate

The owner reported the Production read-only results on 2026-12-23. The transaction was read-only, ten migrations were finished, and there were zero history entries for `20261226120000_release_unconfirmed_invitation_claims`. The original index was unique, valid and ready, with the original columns and `is_active` predicate. This matches the earlier strict-TLS read-only Development check. The owner also confirmed that the effective configuration of the PR #18 API Preview branch uses that same Development database.

The obsolete migration was removed from the draft. The Prisma directory, including the schema and all ten migration files, matches PR #17. This release requires no hosted migration or rollback DDL. No hosted database was changed during cleanup. The query below is retained for release verification.

Use the existing independently verified Supabase project reference and a read-only operator connection with TLS hostname and CA verification. Match the full project reference from the dashboard against the connection, use the approved vault or service profile, and share only the query output. Never paste credentials into chat or command arguments. Run separately on Production and on any Preview database that differs from Development.

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';

SELECT
  count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS finished_migrations,
  count(*) FILTER (WHERE migration_name = '20261226120000_release_unconfirmed_invitation_claims') AS disputed_entries,
  count(*) FILTER (WHERE migration_name = '20261226120000_release_unconfirmed_invitation_claims'
    AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS disputed_applied
FROM public._prisma_migrations;

SELECT i.relname AS index_name, x.indisunique, x.indisvalid,
       pg_get_expr(x.indpred, x.indrelid) AS predicate
FROM pg_catalog.pg_index x
JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid
WHERE x.indrelid = 'public.registration_members'::regclass
  AND i.relname IN ('registration_members_active_student_term_key',
                    'registration_members_confirmed_student_term_key');

ROLLBACK;
```

If a later check shows a disputed history entry or a changed index, stop and review the catalog before deploying. Any corrective DDL requires separate approval. Preserve all data and Prisma history.

## Scheduling activation and limitations

The hosted cutover is intentionally inactive. During an explicitly approved Production rollout, set the reviewed UTC constant in `schedule.ts`. Deploy the same immutable boundary wherever the API serves a shared database, and do not move it after activation. A project created before the instant keeps the PR #17 snapshot-anchored schedule. A project created at or after it uses the term window and the seven-day rule. No environment setting or schema change is required. Test the boundary locally with an injected cutover and clock before approving the rollout.

For the supplied weekly fixture, a project created December 9 in the December 7–27 term with Tuesday deadlines has one eligible period, December 21–27, due December 22. A term with no eligible reporting deadline creates no artificial period. A project whose snapshot requires reporting cannot complete successfully without at least one approved report. The existing authorized cancellation process remains available. Term date edits can affect future generated windows, while existing persisted periods keep their original values. The owner should review short-term configurations before activation.

## Production smoke checklist after separate approval

1. Confirm the exact release and ten-migration inventory, the valid PR #17 index, and the inactive or explicitly approved schedule cutover. Confirm both Vercel Preview checks before any rollout.
2. With separate approved synthetic records, create overlapping terms. Verify the established lifecycle rules and cross-term student conflicts for registration, direct creation, invitation and both authorized approval paths.
3. Check that a missing enabled work item blocks evaluation, that a missing required evaluation blocks both confirmation roles, and that either participant can confirm first once their requirements are satisfied.
4. Verify successful completion before term end when all applicable conditions are met, including a reporting example with other missed periods. Confirm existing completed history and private downloads remain authorized and unchanged.
5. If the cutover is approved and active, check the eligible deadline at exactly seven local calendar days and verify pre-cutover historical schedules. Preserve demo accounts, then check tenant isolation and the registration-review and completion transaction paths from PRs #17 and #15.
