# Business rule hardening and pre-defense verification

Baseline: `1845590` on `main` includes PR #17 and PR #15. This change is post-handover stabilization. Both scoped Prisma timeouts remain in place.

## Audit matrix

| Requirement | Baseline and confirmed gap | Decision and regression coverage |
| --- | --- | --- |
| §2 Academic term overlap | Date order and tenant-scoped code uniqueness existed. Inclusive ranges were not compared, and edits read outside the write transaction. | Serialize term writes with one transaction advisory lock per university. On create or date change, compare inclusive dates with all terms, including closed terms, and exclude the edited record. Allow name and status corrections on legacy terms. HTTP tests exercise racing writes, touching endpoints, cross-tenant independence, self-exclusion and adjacent dates. |
| §3 Term lifecycle | The API and dialog allowed creation as active. Registration and direct creation checked only CLOSED, so an expired but open term still accepted new work. | Create PLANNED, manually activate within the inclusive UTC+07:00 date range, and reject entirely expired creation. A term row is checked under a shared lock when accepting new registrations or creating projects. Workflow publishing and closing still use their established rules. Expiry preserves revisions, resubmission, invitation responses, rejection, withdrawal and ongoing project activity. Approval still cannot create a project after expiry. |
| §4 Student eligibility | Application guards locked students but checked membership per term. Pending invitations occupied the same-term unique index. Graduation was already checked across all terms. | Under the existing student locks, check all active projects and all confirmed open registration memberships. Check each selected member, recheck acceptance, and exclude the approved request during its atomic transition. Narrow the existing per-term index to confirmed memberships. Tests cover competing acceptances, pending invitations, revision, cancellation, graduation and the two-member approval rollback from PR #17. Legacy conflicting fixtures use SQL only in disposable PostgreSQL. |
| §5 Schedule and deadlines | The immutable snapshot creation date anchors 7-day and 14-day windows in UTC+07:00. The last matching weekday is due at local end of day. There is no schedule horizon at term end. The list previously recalculated dates even for persisted rows. | Use persisted dates for submitted periods and keep the existing formula for generated periods. The weekly Dec 21–31 example yields Dec 22 and Dec 29 inside the term. Later and due-day anchors and the established biweekly cadence have deterministic tests. A future finite schedule for new projects requires a persisted horizon and owner review. |
| §6 Group activities | Reports and documents already belong to the project, record the actual submitter and serialize submissions using a project lock. Document response hydration was inside the storage cleanup catch even after database commit. | Preserve group ownership and state transitions. Run storage compensation only for metadata transaction failure. Regression coverage exercises two concurrent students, a different revision author, timestamps and historical access. |
| §7 Missing reporting periods | The progress page already distinguishes missed and overdue periods and preserves late revisions. Completion checked only submitted rows and required at least one approved report. Enabled progress always implies a completion requirement in the existing snapshot schema. | Administrative completion waits until the inclusive term end has passed in UTC+07:00. Every snapshot reporting deadline within the term must have a report, and submitted reports must be approved. Deadlines beyond term end do not create mandatory periods for completion. The completion view distinguishes elapsed missing periods from future obligations and unapproved submissions. Late first submissions and requested revisions follow the existing snapshot rules. Tests cover zero, one and two reports, pending review, revision, and the inclusive deadline. |
| §8 Individual confirmations | Student and supervisor confirmations are actor-scoped, append-only and unique per participant. The API allowed confirmation before required work was approved. | Require the same applicable approved work as administrative completion and return the reason to the frontend. The term clock, recorded evaluation and other confirmations are separate administrative requirements and do not block an individual confirmation. Approved work cannot be reopened through current endpoints. Changing a term end can alter its required periods. Final completion always rechecks the work under locks. Confirmation rows remain intact. |
| §9 Evaluation outcomes | University Admin alone records versioned evaluations and completes projects. Evaluation result is free text, and COMPLETED confers graduation. Calendar date validation did not exclude a future defense. | Reject future defense dates. Retain append-only versions and a separate administrative cancellation with a reason. The owner deferred structured outcomes and changed graduation semantics. The service continues to allow a valid evaluation with unmet work and does not infer pass or fail from free text. |
| §10 Legacy data and migration | Existing terms, memberships, evaluations, confirmation evidence and report rows may predate these rules. This audit does not infer their Production contents. | No row rewrites or global uniqueness additions. New eligibility applies when trying to acquire a new claim, with historical reads and legitimate releases still available. A read-only diagnostic for an approved operator is below. |
| §11 Engineering and checks | Role checks, tenant scoping, pinned snapshots, group-level activity locks, audit rows and notifications were already present. | Extend the existing services and frontend messages. Lock the term or students on the affected write path and retain both targeted timeout fixes. Use the disposable database harness and existing API and frontend build and test entry points. |
| §12 Release scope | The Final Report and its artifacts, the existing deployments and hosted datasets are outside the change. | Dedicated draft to `main`. Preview deployment checks and local verification are recorded with the draft. Production migration, approval and rollout are separate gates. |

## Owner decisions and follow-up

- **Term end and missing reports.** The owner ruled out completion before the term ends. The PR keeps the established snapshot schedule and uses the term end only to bound mandatory reporting for completion. A missed first submission with late submission disabled blocks completion, with no automatic change to the project lifecycle. Requested revisions remain possible.
- **Workflow configurability.** The owner elected to keep the existing snapshot settings. Enabled progress reporting remains a completion requirement, so there is no distinct enabled-but-optional flow under this version of the catalog.
- **Schedule compatibility.** The owner elected to keep the rolling snapshot cadence. Existing projects can continue eligible activities after expiry. If a finite schedule is approved later, persist its horizon on new snapshots and keep the stored rows authoritative. A partial last window only contributes a mandatory deadline if its existing snapshot-derived deadline falls within the term.
- **Expired registration revisions.** The owner elected to retain revision and resubmission for history while blocking approvals that would create projects.
- **Official outcome.** Add a nullable enumerated outcome to existing evaluation versions, covering successful and unsuccessful. Preserve existing free text and timestamps. Require a structured outcome for new evaluations and an explicit successful version where an evaluation is required or already exists before graduating an active project. Unsuccessful versions must remain recordable with missing work and must block graduation. Correct historical ambiguity by appending a version, without inferring a result from text or rewriting history. Review the migration and operator procedure separately.
- **Confirmations after a term date edit.** Final completion rechecks all mandatory work, including newly applicable periods. If the institution later requires every participant to reconfirm after a material scheduling change, use append-only reconfirmations with explicit supersession and audit evidence. The existing unique participant row cannot support repeated confirmations on its own.

## Migration and legacy diagnostic

The invitation migration builds a unique index over a subset of the keys already protected by the old index. It does not rewrite memberships or impose a new global uniqueness requirement. Both index changes are transactional. Run the reviewed migration before enabling the new invitation behavior in an environment. Rollback to the old index requires checking for pending and confirmed rows that now share a student and term. Do not automatically remove those invitations.

The following queries return counts only. Use them through an explicitly authorized read-only Production connection or against a disposable test copy. The cross-membership count includes a learner claimed both by an unresolved registration and an active project.

```sql
BEGIN READ ONLY;
SELECT count(*) AS overlapping_term_pairs
FROM academic_terms a
JOIN academic_terms b ON a.university_id = b.university_id AND a.id < b.id
 AND a.start_date <= b.end_date AND a.end_date >= b.start_date;

WITH claims AS (
  SELECT university_id, student_id, 'registration' AS kind
  FROM registration_members WHERE is_active AND status = 'CONFIRMED'
  UNION ALL
  SELECT ps.university_id, ps.student_id, 'project'
  FROM project_students ps JOIN projects p ON p.id = ps.project_id
  WHERE ps.is_active AND p.status IN ('IN_PROGRESS', 'UNDER_REVIEW')
), conflicts AS (
  SELECT university_id, student_id,
         count(*) FILTER (WHERE kind = 'registration') AS registrations,
         count(*) FILTER (WHERE kind = 'project') AS projects
  FROM claims GROUP BY university_id, student_id
)
SELECT count(*) FILTER (WHERE registrations > 1) AS multiple_unresolved,
       count(*) FILTER (WHERE projects > 1) AS multiple_active,
       count(*) FILTER (WHERE registrations > 0 AND projects > 0) AS mixed_claims
FROM conflicts;

SELECT count(*) AS persisted_deadlines_before_project_creation
FROM progress_reports r JOIN projects p ON p.id = r.project_id
WHERE r.due_at < p.created_at;

SELECT count(*) AS confirmations_without_required_approved_work
FROM project_completion_confirmations c
JOIN project_workflow_snapshots s ON s.project_id = c.project_id
WHERE (
  EXISTS (SELECT 1 FROM project_workflow_component_snapshots sc
          WHERE sc.snapshot_id = s.id AND sc.is_enabled AND sc.component_key = 'PROGRESS_REPORTING')
  AND (NOT EXISTS (SELECT 1 FROM progress_reports r WHERE r.project_id = c.project_id)
       OR EXISTS (SELECT 1 FROM progress_reports r WHERE r.project_id = c.project_id AND r.status <> 'APPROVED'))
) OR (
  EXISTS (SELECT 1 FROM project_workflow_component_snapshots sc
          WHERE sc.snapshot_id = s.id AND sc.is_enabled AND sc.component_key = 'FINAL_DOCUMENT_SUBMISSION')
  AND (SELECT d.status FROM project_documents d WHERE d.project_id = c.project_id
       ORDER BY d.version_number DESC LIMIT 1) IS DISTINCT FROM 'APPROVED'
);

WITH schedules AS (
  SELECT s.project_id, t.end_date,
         (s.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS anchor,
         CASE sc.settings->>'frequency' WHEN 'WEEKLY' THEN 7 WHEN 'BIWEEKLY' THEN 14 END AS days,
         (sc.settings->>'dueDayOfWeek')::int AS weekday
  FROM project_workflow_snapshots s
  JOIN academic_terms t ON t.id = s.academic_term_id
  JOIN project_workflow_component_snapshots sc ON sc.snapshot_id = s.id
  WHERE sc.is_enabled AND sc.component_key = 'PROGRESS_REPORTING'
    AND EXISTS (SELECT 1 FROM project_completion_confirmations c WHERE c.project_id = s.project_id)
), periods AS (
  SELECT s.*, g.period_number, s.anchor + (g.period_number * s.days - 1) AS period_end
  FROM schedules s
  CROSS JOIN LATERAL generate_series(1, (s.end_date - s.anchor) / s.days + 1) AS g(period_number)
  WHERE s.end_date >= s.anchor AND s.weekday BETWEEN 1 AND 7
), gaps AS (
  SELECT DISTINCT p.project_id
  FROM periods p
  LEFT JOIN progress_reports r ON r.project_id = p.project_id AND r.period_number = p.period_number
  WHERE p.period_end - ((extract(isodow FROM p.period_end)::int - p.weekday + 7) % 7) <= p.end_date
    AND r.status IS DISTINCT FROM 'APPROVED'
)
SELECT count(*) AS confirmations_with_missing_or_unapproved_mandatory_periods
FROM project_completion_confirmations c JOIN gaps g ON g.project_id = c.project_id;
ROLLBACK;
```

The confirmation counts screen current evidence and can include future mandatory deadlines for projects still in progress. They do not classify whether work was missing on the original confirmation date. The owner authorized aggregate Production diagnostics and will supply counts through the approved channel. This workspace did not expose a separately verified Production database connection, so no Production SQL was run.

## Production verification after approval

1. Run the authorized read-only counts and review exceptions before migration or release. Keep any conflicting historical rows for institutional resolution.
2. Apply the approved migration and verify the index predicate and Prisma migration history before deploying the matching API and Web commits.
3. In an approved synthetic dataset, exercise adjacent and overlapping terms, first-day and last-day activation, denial after expiry, a pending invitation, competing acceptance and approval into one project.
4. Verify team reports and documents, private downloads and revision history, individual confirmation feedback, and final authorization. Verify PR #15 completion and PR #17 registration approval with the existing transaction budgets.
5. Compare read-only access for historical and legacy records and verify cross-university denial without changing demo accounts.

## Local verification

| Check | Result |
| --- | --- |
| API and Web `npm run build` | Passed, including TypeScript builds. |
| API Oxlint type-aware and changed-file Prettier, Web `npm run lint` | Passed. |
| API `npm run prisma:validate` | Passed with Prisma 7.10.1. |
| API HTTP end-to-end | 23 passed. |
| API units | 203 passed. The previously documented synthetic Backspace case fails on Windows. |
| Web `npm test` | 132 passed. |
| Focused PostgreSQL completion, registration and activities | All 7 completion cases and 33 registration and activity cases passed. |

The full PostgreSQL run and the exact Preview deployment results for the current commit are recorded in [Draft PR #18](https://github.com/huylegia25/graduation-project-management-platform/pull/18).
