# Seven-day reporting schedule rollout

## Production verification from PR #19

Production is on squash commit `791826b`. The owner supplied read-only audit totals for both approved smoke-test batches. The three fresh races in `PR18-SMOKE PR19 AMXZVV6F2` each returned HTTP 200/409/409. Each produced one active project, a snapshot tied to the pinned workflow, one approval event and audit, and three notices to distinct intended recipients. Each competing registration remained pending with no project, approval audit or notice. The original audit also confirmed one student and one lecturer confirmation, with two matching audit rows, on both confirmation fixtures.

The isolated HTTP 503 at `2026-12-23T08:28:27.982Z` occurred during authentication's principal lookup. Vercel correlation ID `zh9sd-1798014504858-237876d472ea` identifies the request. The backend logged `Error` without a code. Local pool checkout and connection establishment timeouts produced the same signature, and a slow query also produced an unclassified `Error`. The original cause is unconfirmed. The 503 did not recur in the three fresh Production races. This release makes no authentication or transaction changes.

## Cutoff and release gates

The owner-approved cutoff is `2026-12-24T02:00:00Z` (Thursday, December 24 at 09:00 in Vietnam). The owner accepted a one-hour deployment observation window. Both Production deployments and their stable aliases must be verified by `2026-12-24T01:00:00Z` (08:00 in Vietnam).

The approved cutoff is set in the draft. Automatic Preview deployments are authorized. Merging and Production deployment require separate approval. If any release gate fails or both Production deployments cannot be verified by the deadline, stop and obtain approval for a new future cutoff before release.

Only the recorded project creation instant selects the schedule. A project created before the cutoff uses the original PR #17 snapshot-anchored schedule. A project created at or after the cutoff uses the existing seven-calendar-day calculation in UTC+07:00. Existing stored period dates and deadlines, submissions and revisions remain authoritative. No migration, schema change, configuration change or historical data rewrite is needed.

## Verification and rollback

1. Verify the exact draft commit and run the schedule unit tests at cutoff minus one millisecond, exactly at the cutoff and plus one millisecond. Run the isolated PostgreSQL cases for stored periods, revisions and late submission. Review the diff before approving the release.
2. After separate deployment approval, verify the production aliases and Git commit before the cutoff. Record the previous compatible deployment. Use authorized read-only requests to compare pre-cutoff project reporting windows and persisted history with the baseline.
3. After the cutoff, compare a pre-cutoff project and a newly created post-cutoff fixture. Any new hosted fixture requires separate write approval. For a project created December 24 with a Thursday deadline and a biweekly term anchored December 24, the first eligible deadline is December 31 at 23:59:59.999 in Vietnam (`2026-12-31T16:59:59.999Z`), visible while that reporting period is open. Validate the calculated deadline without waiting for its due date. A project created December 24 in a term that ends December 27 has no eligible deadline. If its workflow requires a report, completion remains blocked.
4. Before cutoff, a rollback can restore the previous deployment without affecting new-schedule projects. After cutoff, preserve the exact approved timestamp in any rollback build that serves reporting. An earlier deployment with the feature disabled would recalculate the schedule for post-cutoff projects. Preserve all recorded periods and submissions during recovery.
