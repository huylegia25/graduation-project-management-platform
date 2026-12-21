# Open Questions

Unresolved decisions. Do not implement irreversible choices for these without approval.

## Milestone 0 (infrastructure)

- **OQ-001 Database diagnostics access policy.** `GET /api/v1/health/db` is public in non-production
  environments and disabled in Production. Decide, before enabling it in Production, whether it
  requires authentication (for example PLATFORM_ADMIN only), an internal token, or removal.
  Revisit in Milestone 2.
- ~~**OQ-002 Database TLS verification.**~~ Resolved: certificate and hostname verification are enforced
  with the Supabase Root 2021 CA (see DECISIONS D-003). Remaining follow-up: plan the CA rotation before
  2031-04-26 and confirm the Production project uses the same CA chain.
- ~~**OQ-003 Production activation.**~~ Resolved on 2026-12-20. The separate Supabase Production project has all ten
  reviewed migrations and the initialized workflow catalog. The Production API passed authenticated verification with
  the bootstrapped Platform Admin, including the mandatory first-login password change. The owner activated Production
  Web and verified the Platform Admin browser flow. Public database diagnostics remain covered by OQ-001.
  [Production handover runbook](reports/PRODUCTION_HANDOVER.md#production-web-activation).
- **OQ-004 Preview CORS origins.** Preview frontend origins change per deployment. Decide whether to rely on a
  stable branch alias only, or maintain an explicit allow-list per Preview.
  Observed in Milestone 1 (S2): the Preview values of `FRONTEND_URL` and `VITE_API_BASE_URL` still pointed at the
  Milestone 0 branch aliases and had to be updated manually and both projects redeployed (see PROJECT_STATUS).
  Until decided, repeat that manual update for every new milestone branch. No automation is planned yet.
- **OQ-005 Preview Deployment Protection vs. cross-origin browser calls.** With Vercel Standard Protection
  enabled on the API Preview, browser requests from the web Preview are redirected/denied (HTTP 401) because
  the browser does not carry the API project's Vercel SSO cookie. Decide how Preview verification should work
  (for example per-project protection exceptions, a shared custom domain, or manual verification only).
  No bypass secrets may be committed or shared.
- ~~**OQ-006 Health endpoint cache headers.**~~ Resolved: both health endpoints (including 503 responses) send
  `Cache-Control: no-store` via `NoStoreInterceptor`; ETag is unchanged.

- **OQ-014 Dependency vulnerabilities.** `npm audit` reports 10 findings (3 on the Prisma CLI chain
  `prisma` -> `@prisma/config` -> `effect@3.20.0`, 7 dev-only). Not loaded at runtime (see
  [DEPENDENCY_AUDIT.md](./DEPENDENCY_AUDIT.md)); no change was made. Owner to decide on an `effect` override,
  removing the unused `@nestjs/mau`, a `@nestjs/cli` update, and confirming the Vercel bundle contents.
  Pre-merge review (2026-12-19): `npm audit --omit=dev` still reports the 3 `prisma` -> `@prisma/config` -> `effect`
  findings because `prisma` is the optional peer of `@prisma/client`; the client runtime and `src/` do not
  reference `effect`, but the deployed Function bundle was not inspected. Accepted follow-up, not a merge blocker.
- ~~**OQ-015 Supabase Data API exposure of the `public` schema.**~~ Resolved (2026-12-16, owner verification in the
  Supabase Development dashboard): the Data API is disabled and no schema can be queried through it. The
  migration-level controls (RLS without policies, revoked `anon`/`authenticated` privileges, `_prisma_migrations`
  revoked from every API role) remain as defense in depth; `service_role` keeps full privileges on
  `workflow_component_definitions` via Supabase default ACLs. **Reassess API exposure and privileges if the Data API
  is ever enabled** (Development or Production), and verify the Production project's setting separately (OQ-003).

## Business rules (from AGENTS.md, still open)

- **OQ-010** (RESOLVED by OQ-M4-2): a pending registration keeps the version pinned at submission.
- **OQ-011** (RESOLVED by the owner-approved extension, D-026 to D-028): individual and group projects (1 to 5 students as the current application limit, member confirmation; a declined member means withdraw and register again), registration withdrawal, admin-only cancellation, graduation restriction, and CLOSED-term cleanup exceptions for withdrawal and cancellation. Deferred: replacing a member inside an existing registration.
- **OQ-012** (ANSWERED for Milestone 7, D-033): UNIVERSITY_ADMIN records official evaluation results. The role is a single constant.
- **OQ-013** (ANSWERED for Milestone 7, D-033): students and supervising lecturers confirm per the snapshot flags. UNIVERSITY_ADMIN completes the project.
- **OQ-016** (RESOLVED by owner 2026-12-19, see D-024): the preferred lecturer reviews only when the pinned `lecturerApprovalRequired` is true; University Admin may always review inside their university (and must name the supervisor when no preferred lecturer exists). `requireLecturerPreference=false` makes the preference optional.
- **OQ-017** Progress reporting schedule: anchor date, reporting windows, deadline time, timezone, and late-submission semantics (not implemented in S4; needed in M6).
- **OQ-018** `FINAL_DOCUMENT_SUBMISSION` limits (1-50 MiB, default 20, PDF/DOC/DOCX) are provisional and must be verified against the real upload architecture and storage limits (for example the Vercel request body limit and Supabase plan limits) in M6.
- **OQ-017 (ACCEPTED by owner, 2026-12-19)**: UTC+07:00 timezone; the first period starts from project snapshot creation. Remaining details: fixed UTC+07:00 calendar; period 1 starts on the local date of the snapshot creation; periods are 7 (WEEKLY) or 14 (BIWEEKLY) days; due at the end of the last day in the period whose ISO weekday equals `dueDayOfWeek`; a late first submission is rejected unless `allowLateSubmission` (then flagged late); revisions are never flagged late; one report per period.
- **OQ-018 (RESOLVED for Development)**: the 1 to 50 MiB snapshot setting is unchanged and existing snapshots are not modified. The effective upload limit is the smaller of the snapshot limit and the environment limit; hosted storage defaults to a temporary 3 MiB (Vercel request body limit). Future option: direct signed uploads to private storage for larger files.
- **OQ-020 (adapter implemented, bucket pending)**: a Supabase Storage adapter (private bucket `project-documents`, backend-only service key) exists next to the local driver. The owner must create the Development bucket and set the Preview variables (README). Production storage is not configured. Document revision behavior accepted: a wrong upload cannot be replaced until the lecturer requests a revision.
- **OQ-019** (ANSWERED for Milestone 7, D-033/D-034): completion rules follow the snapshot and both confirmations may be disabled together. COMPLETED is terminal. Other projects keep their status and University Admin handles cleanup. Personal in-app notifications are delivered in Milestone 8 (D-036).
- **OQ-020** Whether Swagger UI on Preview needs protection beyond Vercel Deployment Protection (S5). Currently it is enabled on Preview only; Production and unknown environments are disabled.

## Authentication and deployment (Milestone 2, S7-B; classification in PROJECT_STATUS.md)

- **OQ-021** Production authentication stance: keep the Production API without a database (Option A) at merge, or provision a separate Production database (Option B). **Decided (S7-C): Option A**, see D-020.
- **OQ-022** Public auth-route abuse protection beyond per-instance scrypt limits and account lockout: whether to add a Vercel WAF rate-limit rule (Hobby allows 1 rule, fixed window, IP/JA4 keys, per region) and its thresholds.
- **OQ-023** Refresh-token and revoked-session retention: purge policy and scheduler (no background process exists on Vercel; candidate is a Vercel Cron or a manual operator script).
- **OQ-024** Production web notice implemented in S7-C (`VITE_AUTH_ENABLED=false`, D-020). Still open: the cosmetic `503` error label (`Internal Server Error`) returned when the database is not configured.

## Milestone 4 (workflow configuration)

- OQ-M4-1 (RESOLVED by owner): Project creation (Milestone 5) is blocked when the academic term has no published workflow configuration.
- OQ-M4-2 (RESOLVED by owner, to implement in Milestone 5): a registration request pins the published configuration version at submission. On approval the project snapshot is copied from that pinned version, even if a newer version was published meanwhile (superseded versions stay readable because they are immutable). This is consistent with AGENTS.md sections 5 and 7A; the only nuance is that "only published configurations are applied" is read as "a configuration that was published", which includes a version since superseded.
- OQ-M4-3 (RESOLVED by owner): Closed terms cannot be configured.

## Milestone 8 hosted demo decisions

- Approve reusing Supabase Development with a synthetic demo university, or select a separate demo project if physical isolation is needed.
- Confirm who needs Preview access and whether the existing protection permits browser calls across the two Preview origins. Choose any necessary Preview-only access changes before deploying. See [Demo guide](./reports/DEMO_GUIDE.md).

## Post-handover stabilization follow-up

- **OQ-025** Structured official outcomes and legacy evaluations. The owner deferred schema and graduation changes. Decide how to classify unsuccessful outcomes and require explicit success without rewriting historical evaluations.
- **OQ-026** Whether a material term date edit should require append-only reconfirmation after the newly required work is approved. The final completion check already revalidates the work.
- **OQ-027** Run the authorized aggregate Production diagnostic once a verified read-only connection is available. Review any legacy conflict without automatic data repair. [Diagnostic and compatibility assessment](reports/BUSINESS_RULE_HARDENING.md#migration-and-legacy-diagnostic)
