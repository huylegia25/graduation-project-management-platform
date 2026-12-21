# Project Status

Last updated: 2026-12-21 (pre-defense business rule hardening)

## Summary

- **Post-handover registration review hotfix:** PR #17 was squash-merged as `1845590` and the owner confirmed completion. Vercel Production logged `P2028` at the reported failure time. A resubmitted two-student group approval reproduced it on disposable PostgreSQL. [Incident and regression evidence](./reports/PRODUCTION_REGISTRATION_REVIEW_HOTFIX.md).
- **Pre-defense hardening:** The hotfix branch contains term and eligibility safeguards, completion after the end of term, and mandatory-report and individual-confirmation checks. Hosted data and migration verification remain a later release gate. [Audit, migration impact and verification checklist](./reports/BUSINESS_RULE_HARDENING.md).

- **Milestone 6: COMPLETED.** PR #11 was squash-merged into `main` as `f0d1f1e` ("feat: Milestone 6 progress
  reporting, final document submission and private storage (#11)"); local `main` was fast-forwarded to it. Recorded
  facts: migration `20261223120000_progress_reports_and_final_documents` applied to Supabase Development; 8 screenshots
  captured by the owner (not in the repository); real Supabase Storage adapter smoke test passed at adapter level;
  Production verification confirmed by the owner. Test counts: the 528-test figure is one full run recorded in
  `MILESTONE_6_EVIDENCE.md` before the follow-up; later runs were targeted and are recorded separately there (the
  509 Milestone 5 tests were not rerun individually). Limitation: the deployed Preview API upload path was not
  exercised.
- **Milestone 7 (evaluation and completion): COMPLETED.** PR #12 was squash-merged as
  `3dbbf3d32634336ac417682bbeff37f0a39541ea`. The agent verified the single-parent commit on `origin/main`
  and fast-forwarded local `main`. The owner confirmed Production verification passed under Option A.
  Both Vercel Preview deployment checks reported success on PR head `7a1c738` (GitHub commit statuses).
  The owner captured seven screenshots from the Milestone 7 checklist.
  Migration `20261224120000_project_evaluation_and_completion` succeeded on Supabase Development. The recorded
  check found nine matching migrations and an empty schema diff. Test results below and in the evidence belong
  to the recorded runs. A full suite rerun on the squash commit was outside that verification.
  The unchanged Windows Backspace test failed again in an isolated Milestone 7 run.
  [Milestone 7 evidence and checklist](./reports/MILESTONE_7_EVIDENCE.md).
- **Milestone 8 (dashboards, tests and documentation): COMPLETED.** PR #13 was squash-merged as `5c23645c81a9b287c20dfea11654b1dc6df8cae5`. The agent verified the single new commit on `origin/main` and its matching tree with the PR branch, then fast-forwarded local `main`. The owner accepted all six screenshots and confirmed successful Web and API Production deployments under Option A at milestone closure. The local Chrome and automated results, including the known Windows Backspace failure, are preserved in the evidence. Supabase Development has all ten migrations and the recorded schema diff was empty.
  [Milestone 8 evidence](./reports/MILESTONE_8_EVIDENCE.md) · [Demo guide](./reports/DEMO_GUIDE.md).
- **Final deployment and handover:** PR #14 was squash-merged as `d0a7222a4859039847e3cb823db62c250447dfc3` and local `main` was fast-forwarded. The separate Production database has all ten verified migrations and four workflow definitions. Production API liveness, exact-origin CORS, the bootstrapped Platform Admin's first sign-in and mandatory password change, and the authenticated database read passed. Direct read-only checks verified the private Storage bucket. The owner activated and redeployed Production Web and verified Platform Admin sign-in, dashboard access, Universities access and sign-out. The focused hosted smoke results are recorded below. [Production verification](./reports/PRODUCTION_HANDOVER.md#production-web-activation).
- **Focused hosted defense smoke: PASSED.** Both synthetic universities and all seven demo accounts are provisioned. Group registration and approval, weekly reporting, private file integrity, tenant isolation, evaluation and all three confirmations passed. After PR #15 squash commit `348d305b8893a8dca281ab776adb57c56f3b976e` deployed, the existing project completed successfully. The graduate retained read-only history and authorized PDF access, received the expected notices and was denied new registration. University B retains an active biweekly project. The owner saved all seven credentials in the vault. [Hosted smoke record](./reports/PRODUCTION_HANDOVER.md#focused-hosted-demo-result) · [Defense walkthrough](./reports/DEMO_GUIDE.md#production-defense-walkthrough).
- **Milestone 0: COMPLETED** (approved by the owner on 2026-12-13).
- PR #1 (branch `feat/milestone-0-health-check`, 9 commits) was squash-merged into `main` as commit
  `cdf2a53d39b4c1835c112486ef103070b8ed9179` (merged 2026-12-12T23:28:03Z UTC). PR #2 (docs) was squash-merged as
  `f3d78c8`. The feature branches have not been deleted.
- **Milestone 6 final verification (2026-12-19):** both Preview deployments for commit `65505ac` succeeded. The owner
  reports the 8 screenshots (7 required + 1 progress-report approval) as captured; they are not in the repository.
  Real Supabase Development Storage was then verified at adapter level with the owner-provided local credentials
  (private bucket, upload, byte-identical download, public URL rejected, temporary object deleted, bucket empty). The
  deployed Preview API path was not tested (Deployment Protection not bypassed; Preview Storage variables are an owner
  setting). This verification preceded the PR #11 merge.
- **Milestone 1 (backend foundation and database): COMPLETED.** PR #3 (branch `feat/milestone-1-backend-foundation`)
  was squash-merged into `main` as `a0e51f8`; S1-S7 are completed, Preview-verified and Production-verified by the
  owner. The feature branch has not been deleted. See "Milestone 1" below.
- **Milestone 2 (authentication and tenant authorization): COMPLETED.** PR #5 (branch
  `feat/milestone-2-authentication`, 19 commits) was squash-merged into `main` as `892fd72` on 2026-12-19T03:21:01Z
  (UTC). The feature branch has not been deleted. See "Milestone 2 closure" below. Production runs Option A (no
  database, authentication intentionally unavailable, D-020). Historical
  stage notes below (S0-S7-C) are kept as written and may say "in progress" or "pending merge"; the closure section is
  authoritative. Original summary of the early stages follows. S0 (compatibility validation of `@nestjs/authentication@1.0.0`) accepted by the
  owner; decisions in [DECISIONS.md](./DECISIONS.md) D-013 and D-014. **S1 (dependency and configuration)** is
  committed (`e3174b0`), pushed, and in Draft PR #5 (both Vercel Preview deployments succeeded). **S2-A
    (authentication schema) COMPLETED** (`23aad46`) and **S2-B (hosted Development migration) COMPLETED**:
    migration `20261216120000_create_authentication_tables` (`universities`, `users`, `auth_session_families`,
    `auth_refresh_tokens`, with `session_version`) was applied to Supabase Development only (see "S2-B" below). It
    has NOT been applied to Production, which still has no database. **S3 (authentication services, real store,
    endpoints) is implemented locally** but NOT activated: the module, guard and endpoints are not part of the
    running application until S4 (see "S3" below).
- Milestone 2 Production: both Vercel deployments were verified manually by the owner against the Option A acceptance
  criteria. Production has no database; `/api/v1/health/db` is intentionally disabled there
  (503 `disabled`) and Production must never connect to Supabase Development.
- Open limitation: OQ-005 (Preview Deployment Protection vs. cross-origin calls). OQ-006 is resolved.

## Milestone 0

### Verified (actually executed)

- Local: API lint, unit tests (27), e2e tests (5), and build pass; web lint and build pass.
- Local: `GET /`, `GET /api/v1/health`, and `GET /api/v1/health/db` return 200; `SELECT 1` succeeds against
  Supabase Development over TLS with full certificate and hostname verification (Supabase Root 2021 CA).
- Local: a wrong CA and a hostname mismatch are rejected; `sslmode=disable` in `DATABASE_URL` is ignored.
- Local: `/health/db` returns 503 (`disabled`, `unavailable`, `not_configured`) for production gate, TLS
  failure, unreachable DB, and invalid `DATABASE_SSL_CA`; bodies and logs contained no password, host, or
  project reference. `/health` stays 200.
- Local: no credentials found in any commit or in the working tree; real `.env` files are ignored and untracked.
- Local: CORS allows `http://localhost:5173`, sends no CORS headers to an unapproved origin, and the origin
  parser rejects credentials, paths, query strings, fragments, wildcards, and malformed values (unit tests).
- Local: the status page was checked in a browser for loading, success, and API-unreachable states.

### Preview deployment (verified via GitHub)

- Branch pushed; PR #1 opened as draft, later marked ready and merged. Verified code commit: `fb39cbd`.
- Both Vercel deployments for the PR report success (web project and API project `-zpq3`).
- Web Preview alias: `https://graduation-project-management-platform-git-f703b4-hcmute-itk-22.vercel.app`
- API Preview alias: `https://graduation-project-management-platform-git-fe0734-hcmute-itk-22.vercel.app`
- Agent-side limitation: unauthenticated requests to both Preview URLs return HTTP 302 (Vercel Deployment
  Protection), so the agent could not run hosted tests; the owner verified manually (below).

### Hosted Preview verification (performed manually by the project owner, not by the agent)

Final hosted verification, tested against the deployments for commit `fb39cbd` (both Vercel Previews confirmed by
the owner; later commits are docs only). Earlier rounds covered `1816dfb`:

- API Preview `GET /` returned "Hello World!" (earlier round); `GET /api/v1/health` and `GET /api/v1/health/db`
  returned 200 `ok` (Preview connects to Supabase Development with verified TLS).
- Both health endpoints returned `Cache-Control: no-store`, `Age: 0`, `X-Vercel-Cache: MISS`.
- Web Preview status page: Frontend "Running", API "Reachable", Database "Connected", using the API Preview URL
  (not Production). Tested with browser cache disabled.
- CORS: `https://example.com` got no `Access-Control-Allow-Origin`; the exact web Preview origin got a matching
  `Access-Control-Allow-Origin`. Both responses had `Vary: Origin` and `Cache-Control: no-store`. No wildcard.
- The owner manually checked the API Production environment variables: `DATABASE_URL` is set for Preview and
  Development only, not Production. (Not inspected by the agent.)
- API Vercel Authentication was temporarily disabled for the test and restored to Standard Protection.

### Known Preview limitation (Vercel Deployment Protection)

- An initial cross-origin HTTP 401 was caused by Vercel Deployment Protection (Vercel SSO nonce cookie). The
  integration passed after the owner temporarily disabled Authentication on the API Preview project; it has since
  been restored to Standard Protection.
- Cross-origin browser calls between the two protected Previews may fail again. Not bypassed, and neither CORS
  nor application code was changed (see OQ-005).
- The agent could not run automated hosted tests (HTTP 302 on unauthenticated requests).

### Observations

- Health endpoints send `Cache-Control: no-store` (200 and 503) via `NoStoreInterceptor` (OQ-006 resolved).
  Agent-performed local checks: API lint, unit, e2e, and build all exit 0. Owner confirmed the header on the
  hosted Preview for `fb39cbd`.

### Production verification (performed manually by the project owner, not by the agent)

- After the merge, the owner verified both Production deployments; the Production smoke tests passed
  according to the agreed acceptance criteria. Details beyond that were not supplied to the agent.
- The agent did not run any Production tests and did not change any Production configuration.

### Pending

- None for Milestone 0. Remaining follow-ups: OQ-005, OQ-001, OQ-003 (Production database), and the Supabase CA
  rotation before 2031-04-26 (see [OPEN_QUESTIONS.md](./OPEN_QUESTIONS.md)).

### Assumptions / not verified

- Vercel environment variables were configured by the owner and have not been inspected by the agent.
- Production has no database yet; `/health/db` is disabled there by design.

## Milestone 1 (completed)

Approved scope: Prisma 7.10.1, lazy `DatabaseService`, only the `workflow_component_definitions` table, immutable
seed, global validation and error handling, Swagger (disabled in Production), RLS without client policies.
Stages are approved one at a time by the owner.

| Stage | Content | Status |
| --- | --- | --- |
| S1 | Prisma tooling and strict-TLS migration connection (no models) | Completed (commit `81ce67c`) |
| S2 | `DatabaseService` on PrismaClient + `PrismaPg`, Preview deployment #1 | **Completed** (commit `9928b56`) |
| S3 | `workflow_component_definitions` model, migration, and `_prisma_migrations` hardening (approval gate A) | **Completed** (commit `39fbd07`; migrations applied to Supabase Development; hosted Preview verified by the owner) |
| S4 | Immutable seed (approval gate B) | **COMPLETED** (commit `3f2e76f`; hosted Preview verified by the owner) |
| S5 | Validation, exception filter, Swagger, Preview #2 | **COMPLETED** (implementation `da15f7d`; asset fix `eb201a9`; hosted Preview verified by the owner) |
| S6 | Database integration tests (embedded PostgreSQL, D-012) | **COMPLETED** (commit `076fc8d`; hosted Preview regression verified by the owner) |
| S7 | README, `.env.example`, decisions, ERD, final Preview | **COMPLETED** (commit `3f73b18`; hosted Preview verified by the owner) |

### S3: migrations applied to Supabase Development (executed and verified by the agent)

Design and security rationale: [DECISIONS.md](./DECISIONS.md) D-008. Applied only to Supabase Development; the
target was positively identified by the project reference embedded in both connection usernames (masked in
reports, never recorded here), session pooler port 5432 (`DIRECT_URL`) and transaction pooler port 6543
(`DATABASE_URL`) on the same pooler host, strict TLS (TLS 1.3, certificate authorized), PostgreSQL 17.12.

| Migration | `migration.sql` sha256 (first 16 hex) | Result |
| --- | --- | --- |
| `20261214163500_create_workflow_component_definitions` | `b3e12ccc31366a27` | Applied once; unchanged afterwards |
| `20261215164500_secure_prisma_migrations_table` | `149d9e7fd8d6812e` | Applied once with `prisma migrate deploy` (exit 0) |

- Both history rows are finished, not rolled back, one applied step each, and checksums equal the file hashes.
  `prisma migrate status`: up to date. `prisma migrate diff --from-config-datasource --to-schema --exit-code`: exit 0.
- `_prisma_migrations`: RLS on, FORCE off, 0 policies, ACL reduced to the owner (`postgres`), 0 column ACLs; no
  privileges for `PUBLIC`, `anon`, `authenticated`, or `service_role`, including through role membership.
  `supabase_admin`, `supabase_etl_admin`, and `supabase_read_only_user` still have access (not in the ACL; Supabase
  system roles via superuser or `pg_*` memberships). The Prisma Migrate connection kept working.
- `workflow_component_definitions`: columns, 4 constraints, 3 indexes, trigger, function, ACL, RLS, and row count
  (0) identical before and after the second migration. `anon` and `authenticated` have no access; `service_role`
  keeps full privileges (accepted, OQ-015).
- Runtime: `DatabaseService.ping()` and a Prisma `count()` succeed through the transaction pooler with strict TLS.
  No test rows were written to the shared database; no seed data exists.
- Local checks after the final files: oxlint, `prisma validate`, `build` exit 0; 43 unit tests and 8 e2e tests pass.

### S3: isolated tests and limitations (not Supabase)

- Real Prisma CLI 7.10.1 lifecycle (`migrate deploy`, `status`, `diff`) ran on a disposable local PostgreSQL 19.0
  beta (Supabase is 17.12) with Supabase-like roles and default ACLs: reproduction of the Development state,
  fresh database, non-BYPASSRLS owner, and shadow-database workflow. The unconditional hardening SQL failed the
  shadow workflow (P3006); the conditional version passed everything.
- Failure test: with `service_role` missing, the second migration rolled back entirely, yet Prisma left an
  unfinished history row (bookkeeping is outside the explicit SQL transaction). `migrate resolve` was not run.
- Limitations: PostgreSQL version and role setup are simulations; no Data API (PostgREST) was involved; a cluster
  without any Supabase roles was not tested (the first migration is known to fail on the missing `anon`).
- Not tested against a real Prisma shadow database on Supabase (`migrate dev` was never run there).

### S3: hosted Preview verification (performed manually by the project owner, not by the agent)

- For commit `39fbd07` both Preview deployments (Web and API) were Ready. `GET /` returns 200 `Hello World!`;
  `GET /api/v1/health` and `GET /api/v1/health/db` return 200 with `Cache-Control: no-store`.
- CORS allows the exact Web Preview origin and sends no `Access-Control-Allow-Origin` for `https://example.com`.
- The Web Preview shows Frontend Running, API Reachable, and Database Connected; both health requests return 200
  with browser caching disabled.
- The owner confirmed in the Supabase Development dashboard that the Data API is disabled and no schema can be
  queried through it (resolves OQ-015). API exposure and privileges must be reassessed if the Data API is enabled.

- API: oxlint, `tsc --noEmit`, `prisma validate`, `prisma generate`, and `build` exit 0; 43 unit tests and 8 e2e
  tests pass (previously 27 and 5).
- `prisma validate` and `npm run build` also exit 0 with `DATABASE_URL`/`DIRECT_URL`/`DATABASE_SSL_CA` removed from the
  process environment (`DOTENV_CONFIG_PATH` pointing to a missing file). The built app starts without them.
- Built app against Supabase Development (transaction pooler, verified TLS): `/health/db` 200 `ok`; with
  `VERCEL_ENV=production` 503 `disabled`; without `DATABASE_URL` 503 `not_configured`; unreachable URL 503
  `unavailable` (log shows only an error code). `Cache-Control: no-store` was present on every response.
- A single `PrismaClient` per instance is proven by unit tests (including concurrent first use); it was not
  measured at the database level.
- Not verified: CRUD and interactive transactions through the transaction pooler (deferred to later stages).

### S2: Preview verification (performed manually by the project owner, not by the agent)

- Both Preview deployments (Web and API) were Ready for commit `9928b56` before the configuration-only
  redeployments described below.
- API `GET /` returns `Hello World!`; `GET /api/v1/health` returns 200 `ok`; `GET /api/v1/health/db` returns 200
  `{"status":"ok"}` (Preview reaches Supabase Development through Prisma).
- Both health endpoints return `Cache-Control: no-store` and `X-Vercel-Cache: MISS`.
- CORS: `Origin: https://example.com` receives no `Access-Control-Allow-Origin`; the exact Web Preview origin
  receives a matching header; both responses include `Vary: Origin`.
- The Web Preview shows Frontend Running, API Reachable, and Database Connected; DevTools shows HTTP 200 for both
  health requests with browser caching disabled.
- API Deployment Protection was restored to Standard Protection after testing. OQ-005 remains a known limitation.
- The agent could not run hosted tests (HTTP 302 on unauthenticated requests) and did not inspect Vercel variables.
- Preview URLs (branch aliases):
  - Web: `https://graduation-project-management-platform-git-504b41-hcmute-itk-22.vercel.app`
  - API: `https://graduation-project-management-platform-git-366ad3-hcmute-itk-22.vercel.app`

### S4: seed applied to Supabase Development (Gate B)

- Files: `apps/api/src/database/seed/` (data, logic, guard, CLI, spec), two `package.json` scripts, `.env.example`
  note. Design: D-009. No schema, migration, permission, or dependency change.
- Local checks: lint, build, `prisma validate`, 72 unit tests, and 8 e2e tests pass. Unit tests are mock-based and
  do not prove real database rollback (deferred to S6 isolated integration tests; no conflicting data was
  introduced into the shared Development database).
- Guard fix: `DATABASE_URL` was optional in the guard; it is now required, must match the project reference, and
  must use the transaction pooler (port 6543). Tests added.
- First apply attempt failed with Prisma `P2010` and wrote nothing (table stayed at 0 rows). Cause, confirmed with
  a sanitized diagnostic on Development: Prisma `$queryRaw` cannot deserialize the `void` result of
  `pg_advisory_xact_lock`. Fix: `SELECT pg_advisory_xact_lock(hashtext($1::text)::bigint)::text`. The lock is held
  during the transaction and is free afterwards (verified).
- Preflight (target project `bmyr...dsbp`): both URLs match; `DIRECT_URL` session pooler 5432, `DATABASE_URL`
  transaction pooler 6543; TLS 1.3 with certificate verification on both; both migrations finished, not rolled
  back, checksums match the files; table had 0 rows; PostgreSQL 17.12.
- Apply (once): 4 created, 4 rows written. Post-checks: exactly 4 rows (TOPIC_REGISTRATION, PROGRESS_REPORTING,
  FINAL_DOCUMENT_SUBMISSION, PROJECT_COMPLETION), version 1, `is_active = true`, display names, descriptions, and
  full `settings_schema` equal the seed data; RLS on, FORCE off, no policies on both tables; ACLs unchanged
  (`_prisma_migrations` owner only; `workflow_component_definitions` owner + `service_role`, as accepted in D-008);
  4 constraints, 3 indexes, 1 trigger; `DatabaseService.ping()` ok; Prisma `count()` = 4.
- Dry-run afterwards: 4 unchanged, 0 writes. Idempotency apply (once): 4 unchanged, 0 writes; a hash over IDs,
  `created_at`, `updated_at`, and `is_active` was identical before and after.
- Limitations: real rollback on conflicting content is not tested against a real database yet (S6). Settings
  validation library is deferred to M4. Open questions OQ-016 to OQ-019 added.
- S4 hosted verification (owner, commit `3f2e76f`): both Previews Ready; `GET /` 200 `Hello World!`; both health
  endpoints 200 with `Cache-Control: no-store`; CORS allows the exact Web Preview origin and not
  `https://example.com`; Web shows Frontend Running, API Reachable, Database Connected. **S4 COMPLETED.**

### S5: API foundation (Swagger, validation, error handling)

- Dependencies (exact, no force flags): `@nestjs/swagger@12.1.3`, `class-validator@0.15.1`,
  `class-transformer@0.5.1`. `npm audit` is identical to the baseline (10 findings, same packages); no
  `npm audit fix`. New transitive `@scarf/scarf` has an install script that npm did not run.
- Everything is wired in the shared `configureApp()` (`apps/api/src/app.setup.ts`); `main.ts` is unchanged.
- Swagger UI at `/api/v1/docs`, OpenAPI JSON at `/api/v1/docs-json`, bundled `swagger-ui-dist` assets (no CDN),
  explicit decorators (no compiler plugin). Gating (`apps/api/src/config/swagger.ts`): on Vercel only for
  `VERCEL_ENV` preview/development; `VERCEL_ENV=production` or any other value is off; outside Vercel on for
  `NODE_ENV` development/test or `SWAGGER_ENABLED=true`. Local developers: set `SWAGGER_ENABLED="true"` in
  `apps/api/.env` or run with `NODE_ENV=development`.
- Global `ValidationPipe` (whitelist, forbidNonWhitelisted, forbidUnknownValues, no implicit conversion) and a
  global exception filter returning `{statusCode, error, message, path, timestamp}` (path without query string;
  validation failures add `details: [{field, rules}]` without submitted values; unexpected errors are a generic 500).
- Health contracts are preserved (exact 503 bodies and `no-store`) through a controller-scoped filter that passes
  through only `HealthUnavailableException`.
- Local checks: lint, build, `prisma validate`, 95 unit tests, 23 e2e tests pass. Built app tested locally: docs
  200 with `SWAGGER_ENABLED=true`, bundled asset 200, unknown route returns the standard 404 JSON, health unchanged
  (`not_configured` without a database); with `VERCEL_ENV=production` docs are 404 and `/health/db` is `disabled`.
- Limitations: Swagger UI static assets returned 404 on the first Preview (see "S5 Preview findings"). Whether Preview
  Swagger needs protection beyond Vercel Deployment Protection is recorded as OQ-020.
### S6: Database integration tests (implemented, hosted regression pending)

- `npm run test:db` (embedded PostgreSQL 17.12, see D-012): 4 files, 27 tests pass, run three times; no leftover
  `gpmp-pgtest-*` directories or harness `postgres` processes afterwards.
- Also pass: lint, 95 unit tests, 23 e2e tests, build (no test code or embedded binaries in `dist`),
  `prisma validate`. `npm audit`: 10 findings, identical to the baseline.
- No change to the schema, migrations, seed data or Production configuration. Seed adapter extracted unchanged.
- Hosted regression (owner, Preview, `076fc8d`): root 200; health and health/db 200 with `no-store`; Swagger UI and
  all assets 200; `docs-json` valid; standardized 404 without query string or submitted value; CORS allows only the
  Web Preview origin; Web shows Frontend Running, API Reachable, Database Connected. **S6 COMPLETED.**
- Focused review of the `seed/run.ts` -> `seed/prisma-seed-database.ts` extraction: the adapter body (read-only
  `SET TRANSACTION READ ONLY`, `pg_advisory_xact_lock` with the `::text` cast, `findByKey` select, `create` mapping,
  `maxWait` 10 s / `timeout` 30 s) is moved verbatim; `run.ts` keeps the same guards, PrismaPg/SSL setup and
  error handling. No behavior change found.
- Audit comparison: the earlier baseline exists only as prose/tables in `DEPENDENCY_AUDIT.md`, not as machine-readable
  JSON. The current `npm audit --json` lists the same 10 packages (`@nestjs/cli`, `@nestjs/mau`, `@prisma/config`,
  `effect`, `external-editor`, `inquirer`, `minimatch`, `prisma`, `tmp`, `undici`), the documented advisories
  (GHSA-7589-6fvf-x4pw, GHSA-3924-r96c-gp9w, GHSA-52f5-9888-hmc6, GHSA-ph9p-34f9-6g65, 21 `undici` advisories) and
  the same severities; `embedded-postgres` adds none. This is a comparison against the documented baseline only.
- Known limitations: `embedded-postgres` is a pinned beta devDependency; Windows + Node.js 24 verified, Linux and
  macOS not verified; embedded tests do not replace Supabase TLS/pooler verification; audit findings stay in OQ-014.

### S7: Documentation and final Milestone 1 preparation (documentation only)

- Updated: root README (environment variables, quality checks, Swagger, migrations and seed, Vercel Preview aliases,
  Deployment Protection, Production without a database), `apps/api/.env.example` comments, API README pointer,
  new [database/ERD.md](./database/ERD.md) (actual `workflow_component_definitions` schema and `_prisma_migrations`
  only), D-012 closure. No schema, migration, seed, dependency or runtime source change.
- Hosted verification (owner, Preview, `3f73b18`): both deployments Ready; root 200; health and health/db 200 with
  `no-store`; Swagger UI, assets and `docs-json` OK; standardized 404 without query string or submitted value; CORS
  allows only the Web Preview origin; Web shows Frontend Running, API Reachable, Database Connected. **S7 COMPLETED.**
- Final local verification: 95 unit, 23 e2e and 27 database integration tests passed; lint, build, `prisma validate`
  and web lint/build passed.

### Milestone 1 status

**Milestone 1: COMPLETED.** All stages S1-S7 are completed. PR #3 was squash-merged into `main` as `a0e51f8`
(base `f3d78c8`). Both final Preview deployments and both Production deployments (built from `a0e51f8`) are Ready.

Tests run by the agent (local, before merge): 95 unit, 23 e2e and 27 database integration tests passed (the
database tests in three consecutive runs); API lint, build, `prisma validate`, and web lint/build passed.
`npm audit` findings match the documented OQ-014 baseline.

Manual hosted verification performed by the owner (not by the agent):
- Preview for S1-S7 (last: `3f73b18`).
- Production smoke tests on `a0e51f8`: `GET /` 200 Hello World; `/api/v1/health` 200 `ok` with `no-store`;
  `/api/v1/health/db` 503 `{"status":"disabled"}` with `no-store`; `/api/v1/docs`, `/api/v1/docs-json` and
  `/api/v1/docs/swagger-ui.css` 404; unknown route returns the standardized JSON 404 without the query string or
  submitted value; CORS gives no `Access-Control-Allow-Origin` for `https://example.com` and the correct header for
  the exact Production frontend origin; the Production frontend shows Frontend Running, API Reachable and
  Database Check disabled, and uses the correct Production API URL.

Database state: two migrations and four predefined workflow component definitions were applied and verified on
Supabase Development only. Production remains intentionally without a configured database; no migration or seed
was run against it (OQ-003).

Remaining limitations (unchanged, open): OQ-014 (npm audit findings; the `effect` advisory and the contents of the
actual Vercel Function bundle must be re-reviewed before business functionality is introduced), OQ-005, OQ-020,
and the embedded-postgres limitations (pinned beta devDependency; verified on Windows and Node.js 24 only; does
not replace Supabase TLS and pooler verification).

Milestone 2 is the next milestone and has NOT STARTED.

### Pre-merge review of PR #3 (agent, against `main` `f3d78c8`)

- Scope: 52 files, 10 commits; backend foundation only (Prisma, one catalog table, seed CLI, validation, exception
  filter, Swagger, health contract preservation, tests, docs). No authentication, tenancy or business endpoints.
- No conflicts with `main` (merge-tree clean); branch equals its remote; both Vercel statuses `success`.
- No `.env`, `.vercel`, generated client, SQL dumps or test artifacts tracked (`src/generated/` is ignored). Only
  the two approved migration files are SQL. `infra/` is untracked and not part of the PR.
- Runtime code does not import `embedded-postgres`, vitest, supertest, `dotenv` or `test/`. `tsconfig.build.json`
  excludes tests. `main.ts` keeps `void bootstrap()` and ESM.
- Production: no `DATABASE_URL`; `/health/db` is `disabled`; the seed CLI refuses Vercel/production and has no
  loopback exception; Swagger gating fails closed (simulated Production locally: docs, docs-json and asset 404).
- The PR description was stale (it described S1-S2); the squash commit message was used for the final history.
- OQ-014 audit detail. `npm audit`: 10 findings. `npm audit --omit=dev`: 3 high (`prisma` -> `@prisma/config` ->
  `effect@3.20.0`, GHSA-7589-6fvf-x4pw). `prisma` is a devDependency, but npm also installs it as the optional peer
  of `@prisma/client`, so it appears in the production tree; therefore "only devDependencies" is not a sufficient
  argument. Evidence that it is not executed: `@prisma/client` runtime files and `src/` do not reference `effect`
  or `@prisma/config`. The other 7 findings (`@nestjs/cli`, `@nestjs/mau`, `inquirer`, `external-editor`, `tmp`,
  `undici`, `minimatch`) are dev-only (build/tooling). Limitation: the contents of the actual Vercel Function
  bundle were not inspected, so presence of `effect` in the deployed bundle is unconfirmed.

### Open questions at merge (classification)

| OQ | Verdict | Justification |
|---|---|---|
| OQ-003 Production database | Accepted follow-up (owner decided: Production stays without a database in Milestone 1) | The no-DB state is supported and verified locally and in M0 |
| OQ-005 Preview Deployment Protection | Accepted follow-up | Preview-only; Production is unaffected |
| OQ-014 Dependency vulnerabilities | Accepted follow-up, owner awareness required | One high ReDoS advisory (`effect`) sits on a CLI-config path not used at runtime; no fix applied; bundle contents unconfirmed |
| OQ-020 Swagger protection on Preview | Accepted follow-up | Swagger is disabled in Production |
| OQ-001, OQ-004, OQ-010..OQ-013, OQ-016..OQ-019 | Accepted follow-up | Concern later milestones or Preview behavior |

### Milestone 1 acceptance checklist (completed)

- [x] S1-S7 completed and owner-verified on Preview (S1 `81ce67c`, S2 `9928b56`, S3 `39fbd07`, S4 `3f2e76f`,
  S5 `da15f7d`/`eb201a9`, S6 `076fc8d`, S7 `3f73b18`).
- [x] Owner marked PR #3 Ready and squash-merged it as `a0e51f8`.
- [x] Owner confirmed Production settings (below) and ran the post-merge checklist; all items passed (see
  "Milestone 1 status"). Items 9-10 are owner confirmations of environment settings.

### Production settings the owner must confirm before merging (values must not be shared)

- API Production project: `DATABASE_URL` and `DIRECT_URL` are NOT set (and no Development credentials);
  `VERCEL_ENV` resolves to `production`; `FRONTEND_URL` lists only the Production frontend origin.
- Web Production project: `VITE_API_BASE_URL` points to the Production API.
- Node.js 24.x in both projects; Production branch is `main`; no automatic migration or seed step.

### Post-merge Production verification checklist

1. Both Production deployments are built from the squash merge commit on `main` (record its hash).
2. `GET /` on the Production API: 200.
3. `GET /api/v1/health`: 200 with `Cache-Control: no-store`.
4. `GET /api/v1/health/db`: 503 `{"status":"disabled"}` with `Cache-Control: no-store`.
5. `/api/v1/docs`, `/api/v1/docs-json` and `/api/v1/docs/swagger-ui.css`: 404.
6. An unknown route returns the standardized 404 JSON without the query string or submitted value.
7. CORS: the Production frontend origin is allowed; `https://example.com` gets no `Access-Control-Allow-Origin`.
8. The Production frontend loads and reaches the Production API (it shows the database as disabled, not connected).
9. Vercel Production environment variables contain no Development database credentials (owner check; do not
   share values).
10. No migration or seed was run against Production (no Production database exists).

### Preview environment variable issue (resolved by the owner, no code change)

- Symptom: the first hosted integration check failed. Cause: the Preview values of `FRONTEND_URL` (API project) and
  `VITE_API_BASE_URL` (Web project) still pointed at the Milestone 0 branch aliases, so the new Preview Web
  origin was rejected by CORS and the new Web build called the old API.
- Resolution: the owner set both variables to the new branch aliases and redeployed both projects.
- **Operating rule for every new milestone branch:** Preview aliases are branch-specific (OQ-004). Before hosted
  verification, update `FRONTEND_URL` (API, Preview) and `VITE_API_BASE_URL` (Web, Preview) to the new aliases and
  redeploy, since both values are read at build or start time. No automation is implemented yet.

### Dependency vulnerabilities

- Reassessed after S2; no confirmed issue blocks S2 or S3. Details, evidence, uncertainties, and options:
  [DEPENDENCY_AUDIT.md](./DEPENDENCY_AUDIT.md). No dependency was changed, upgraded, or downgraded.

## Baseline URLs (owner-reported)

- Frontend Production: https://graduation-project-management-platf-rose.vercel.app
- API Production: https://graduation-project-management-platf-six.vercel.app

## Database and migrations

- Supabase Development project: `graduation-platform-dev` (connectivity verified with `SELECT 1` only).
- Prisma 7.10.1 is configured; `apps/api/prisma/schema.prisma` has `WorkflowComponentDefinition` plus the
  authentication models (`University`, `User`, `AuthSessionFamily`, `AuthRefreshToken`, enum `UserRole`).
  Three migrations are applied to Supabase Development (see "S3: migrations applied" and "S2-B") and four
  predefined component definitions are seeded there. Production has no database and no migrations or seeds were
  run there.

### Milestone 2, S2-B: authentication migration applied to Supabase Development (executed by the agent)

- Approved by the owner for Supabase Development only. Migration `20261216120000_create_authentication_tables`,
  SHA-256 `785d97e178867f5cd456d4c7520fa36daef2b2e411beda340c2817157056eb8c` (the stored Prisma checksum matches).
  Applied once with `prisma migrate deploy` over `DIRECT_URL` (session pooler, port 5432, strict TLS). No
  `migrate dev`, `db push`, reset, `migrate resolve`, seed or manual repair. The SQL file is unchanged; the
  migrations directory already carries `.gitattributes` (`* text eol=lf`), so no line-ending change was needed.
- Preflight (read-only, target `bmyr...dsbp`, masked): both URLs on the same pooler host and project, ports 5432 and
  6543, TLS 1.3 with a verified certificate, PostgreSQL 17.12, schema `public`, tables owned by `postgres`
  (non-superuser, BYPASSRLS), both earlier migrations finished with matching checksums, exactly one pending
  migration, catalog = 4 rows (fingerprint recorded before and after: identical).
- Post-checks (read-only): `migrate status` up to date; `migrate diff` datasource to schema reports no difference;
  enum `user_role` has the four roles; 36 columns, 13 indexes, 25 constraints (4 PK, 3 FK all RESTRICT, 18 CHECK),
  6 triggers enabled; RLS enabled on all six public tables with no policies; no grants for PUBLIC, `anon`,
  `authenticated` or `service_role` on the four new tables or the six new functions; the pre-existing protections
  of `_prisma_migrations` and `workflow_component_definitions` are unchanged; all four new tables are empty; the
  runtime connection (transaction pooler, strict TLS) reads them; no test data was inserted.
- Retention policy (owner-approved): retain used refresh tokens and revoked or expired session families until the
  family expiration plus 30 days. The purge job is NOT implemented and needs its own reviewed migration (triggers
  currently block updates to `revoked_at`, and RESTRICT FKs require deleting tokens before families).
- Still pending (S3 and later): the real Prisma store with the official contract suite and race tests (see D-014),
  JWT secrets, Platform Admin bootstrap, endpoints and guards, the Production database decision (pre-merge gate),
  OQ-014 (open), WAF and rate limiting.

### Milestone 2, S3: authentication services and token management (implemented locally; not pushed)

- Scope: password service, login and lockout, the real Prisma `RefreshTokenStore`, JWT identity provider and the six
  `/api/v1/auth` endpoints, in an isolated `AuthModule`. Contracts, transaction boundaries, lock order and
  concurrency design: [DECISIONS.md](./DECISIONS.md) D-015. **Not activated**: `AuthModule` is not imported by
  `AppModule`, so no authentication route exists in `main.ts`, Preview or Production. No migration, no Supabase
  connection, no secrets, no Platform Admin bootstrap, no frontend, no dependency change.
- Local results (agent-executed, disposable embedded PostgreSQL only): lint 0 warnings/errors; 121 unit tests
  (+13: policy, semaphore, PasswordService); 23 e2e (unchanged); 104 database integration tests (+50: 10 official
  store-contract cases run against the real store, 40 service/race tests; the new auth spec was run three times,
  all green); `npm run build` and `prisma validate` pass.
- Hardening patch after the owner's source review of `4f3e1a2` (details: D-015, "S3 hardening patch"): token expiry
  rechecked under the locks in `markRefreshTokenUsed`; change-password revalidates family, version, activation and
  lockout inside its transaction; family creation only through the login flow's server-side grant (timing heuristic
  removed); failed-login updates bound to the observed `session_version`; refresh failures use `UNSPECIFIED` instead
  of `REUSE_DETECTED`; one raw password length limit shared by login and change-password. Results after the patch
  (agent-executed, disposable PostgreSQL): lint 0; 121 unit; 23 e2e; 112 database integration (10 official
  store-contract cases on the real store + 48 service/race tests + 54 earlier); build and `prisma validate` pass. Not
  pushed; no hosted verification.
- Finding fixed during S3: the Prisma pg adapter misreads `timestamptz` unless the session time zone is UTC (found
  because the local cluster runs in Asia/Bangkok). All auth SQL now binds ISO UTC text and reads epoch
  milliseconds; the test database defaults to UTC+14 so the regression stays visible.
- Still open: owner confirmation of the five S3 decisions in D-015, S4 (activation, global guard, deny-by-default,
  `must_change_password` enforcement, bootstrap, Swagger bearer docs), per-environment JWT secrets, hosted scrypt
  verification, Vercel WAF/rate limiting, Production database readiness, the purge job, OQ-014.

### Milestone 2, S4: global authentication, RBAC and tenant authorization (implemented locally; not pushed)

- Scope: `AuthModule` is imported by `AppModule`; the package `AuthenticationGuard` and the new deny-by-default
  `AuthorizationGuard` are the only global guards (registered once, in that order, in `AuthModule`); explicit policy
  decorators; `must_change_password` enforcement; tenant helpers. Policy conventions, route matrix and tenant rules:
  [DECISIONS.md](./DECISIONS.md) D-016. No migration, dependency change, hosted database, secret, Vercel setting,
  bootstrap CLI or frontend.
- Results (agent-executed, disposable embedded PostgreSQL only): lint 0; 134 unit (+13 guard/tenant); 23 e2e;
  130 database integration (+18 in `test/db/authorization.db-spec.ts`); `npm run build` and `prisma validate` pass.
- Before any deployment: Preview needs `AUTH_JWT_SECRET` (Secret), `AUTH_JWT_ISSUER`, `AUTH_JWT_AUDIENCE` (Config)
  in addition to the existing variables; without them the API refuses to start. Production needs them too, even
  without a database. Not pushed; no hosted verification.
- Still open: bootstrap CLI, hosted scrypt/Supavisor verification, WAF/rate limiting, Production DB readiness,
  purge job, OQ-014, owner decisions listed in D-016.

### Milestone 2, S5: first Platform Admin bootstrap CLI and S4 finalizations (pushed to Preview)

- S4 finalizations: `logout-all` allowed for `must_change_password` accounts; stable `PASSWORD_CHANGE_REQUIRED` code on the restricted 403; 404 for cross-tenant access approved. D-017.
- CLI: `npm run db:bootstrap-admin:dry-run` (default) and `db:bootstrap-admin:apply`, guarded by the seed target guard, interactive input, advisory-locked single-transaction creation. **Not executed against Supabase Development or Production.** The real Development Platform Admin is not created and awaits explicit owner approval.
- Tests (disposable embedded PostgreSQL only): `src/database/bootstrap/bootstrap.spec.ts` (unit) and `test/db/bootstrap-admin.db-spec.ts` (9 database tests including concurrent creation, rollback and first login).
- Still open: real admin creation approval, hosted scrypt/Supavisor verification, WAF/rate limiting, Production DB readiness, purge job, OQ-014.

### Milestone 2, S3-S5: published to Preview and verified (owner results unless stated)

- Published: S3-S5 commits pushed to `feat/milestone-2-authentication` (Draft PR #5, kept as Draft). Both Vercel Preview checks succeeded for `3b2377d` (agent-observed via GitHub statuses) and are re-checked for the final HEAD below.
- Hosted API smoke tests on `3b2377d` (owner, manual): **12/12 passed** (public routes, Swagger, 401 handling for protected routes, generic login failure, refresh/logout with invalid tokens, CORS, regression checks). No database writes.
- Bootstrap prompt bug (found by the owner on Windows PowerShell): `npm run db:bootstrap-admin:dry-run` printed the target line and then showed no prompt. Root cause (reproduced with synthetic input): `terminal-prompt.ts` printed the question itself and then called `rl.question('')`; readline's redraw (cursor to column 1, clear to end) erased the printed text, leaving a blank line while the CLI waited for input. Ctrl+C then reported "Input was cancelled".
- Fix `2b5579a`: readline draws the question; input muting starts only after it was drawn. `6da1105` removed a control-character regex from the spec. Regression test: `terminal-prompt.spec.ts` renders a minimal terminal screen and asserts the prompt stays visible for ordinary and hidden prompts (fails without the fix); the other prompt tests still cover no echo, Backspace, Enter, Ctrl+C and raw-mode restore.
- Owner-verified on real Windows PowerShell: email and full-name prompts visible and echoed; password and confirmation prompts visible with hidden input; sequential prompt run returned lengths `16 10 2 true`; Ctrl+C returned `ABORTED` with exit code 1; the terminal behaved normally afterwards.
- Development dry-run (owner, approved Supabase Development project): succeeded. It reported that the first PLATFORM_ADMIN would be created with `university_id` NULL and `must_change_password` true, and that no data was written. **Apply has not been run; no Platform Admin exists.**
- Unresolved: Web-to-API connectivity on Preview. Deployment Protection on the API Preview is a suspected cause but has not been verified. No configuration was changed; to be diagnosed before the Web integration milestone.
- Still open: owner approval to create the Development Platform Admin, hosted scrypt/Supavisor verification, WAF/rate limiting, Production database readiness and Production `AUTH_JWT_*`, purge job, OQ-014.

### Milestone 2, S5 completion (owner-executed; no personal data recorded)

- The owner ran the guarded bootstrap CLI against Supabase Development and created the first `PLATFORM_ADMIN` (`university_id` NULL, `must_change_password` true). Not executed by the agent; no identifiers or credentials are recorded here.
- Hosted authentication checks (owner, manual, Preview): **11/11 passed** - initial login, identity (`me`), mandatory password change, old access and refresh tokens invalidated after the change, login with the new password, requirement cleared, refresh rotation, logout, post-logout token invalidation. Together with the earlier 12/12 API smoke tests, **S5 is COMPLETED**.
- Still unresolved (unchanged): Web-to-API Preview connectivity (Deployment Protection suspected, not verified), hosted scrypt/Supavisor verification, WAF/rate limiting, Production database and `AUTH_JWT_*`, purge job, OQ-014.

### Milestone 2, S6-A: frontend authentication foundation (COMPLETED locally; not pushed)

- S6-A is the non-visual foundation (typed client, in-memory session, tests); hardening commit `12e0342`. See [the auth feature README](../apps/web/src/features/auth/README.md) and D-018. Local only; not pushed or deployed.

### Milestone 2, S6-B: frontend authentication UI, protected routes and shell (IMPLEMENTED locally; not pushed)

- Added login page, mandatory and voluntary change-password page, `AuthProvider` over the `authSession` singleton, route guards, MUI application shell and basic role landing pages (D-019). Routes: `/login`, `/change-password`, `/platform`, `/university`, `/lecturer`, `/student`, `/forbidden`, `/status` (public, unchanged), `/` (redirect), not-found.
- Dependencies (owner-approved): MUI 9, Emotion, React Router 8, React Hook Form, Zod 4, `@hookform/resolvers`; dev: React Testing Library, `@testing-library/dom`, `user-event`, jsdom. `@testing-library/jest-dom` was NOT installed (peer `vitest >=5`; Vitest was not upgraded). `npm audit` and `npm audit --omit=dev`: 0 vulnerabilities.
- Agent-run checks: 115 Vitest tests (68 S6-A Node tests + 47 jsdom UI tests), ESLint and `npm run build` passed.
- Known limitations: Vercel deep-link refresh (for example `/login`) needs an SPA rewrite in `apps/web/vercel.json` (not changed; S6-C prerequisite); reload signs the user out; bundle is about 656 kB (a code-split is not done yet); not verified against hosted Preview; Web-to-API Preview connectivity remains unresolved (Deployment Protection suspected, not verified). Landing pages are placeholders without business data.

### Milestone 2, S6-C: local browser integration, UX hardening and SPA readiness (IMPLEMENTED locally; not pushed)

**Disposable local environment (agent-built, loopback only).** `apps/api/test/local-integration/start.mjs` starts an embedded PostgreSQL cluster in a temp directory on a dynamic 127.0.0.1 port, replays the real Prisma migrations, seeds synthetic data and runs the real built API (`dist/main.js`) with a minimal synthetic environment (no `.env` is read; synthetic JWT secret/issuer/audience; per-run random passwords written to a temp `credentials.json`). It fails closed unless the database is loopback, not port 5432/6543, owned by `gpmp_local_owner` and named `gpmp_local_*`. It is not compiled by `tsconfig.build.json` and has no HTTP test endpoints. `stop.mjs` kills only the recorded PIDs and deletes only its own temp directory. No hosted database was contacted.

Fixture: universities `local-a` and `local-b`; users `platform.admin`, `admin.a`, `lecturer.a`, `student.a`, `admin.b`, `student.b`, and `newlecturer.a` (must change password), all `@example.test`.

Commands (PowerShell):

```powershell
# terminal 1 - API + database
cd apps\api; npm run build; npm run local:integration     # Ctrl+C stops and cleans up
# terminal 2 - frontend
cd apps\web; $env:VITE_API_BASE_URL='http://127.0.0.1:3100'; npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
# orphan cleanup if a terminal was killed abruptly
cd apps\api; npm run local:integration:stop
# passwords: read the credentials.json path printed by the launcher (do not share)
```

**Browser tests executed by the agent (integrated browser, synthetic data):** anonymous `/student` redirected to `/login`; empty-form validation; invalid credentials show the generic message; login for all four roles lands on the correct page; direct navigation to another role's route goes to `/forbidden`; `/` and `/login` while signed in redirect to the role home; unknown route shows not-found; reload returns to anonymous; sign-out shows the "server acknowledged" notice; `newlecturer.a` is forced to `/change-password` (direct `/lecturer` is bounced back, only Sign out is offered), client validation, wrong-current-password message (403), success returns to `/login` with a notice, old password rejected, new password works; session revoked elsewhere (via API logout-all) then Sign out of all devices leads to `/login`; `/status` works against the local API; no localStorage/sessionStorage/cookie/IndexedDB entries and no tokens in URLs; no horizontal overflow at 375 px, drawer and account menu work; Enter submits the login form. CORS (curl): allowed origin receives `Access-Control-Allow-Origin`, a foreign origin receives none. Console showed only the expected 401/403 resource messages from deliberate failures; `net::ERR_ABORTED` on 204 responses is a browser artifact of the page navigating away.

**Defect found and fixed:** when the session was already revoked, "Sign out of all devices" (and change password) cleared the session but showed no notice because the action was flagged user-initiated. The provider now shows the expiry notice when the action fails and the session is anonymous (regression test added; 116 tests).

**Not executed (owner):** real multi-context/multi-device concurrency (the sandboxed browser cannot open a second context), visual contrast audit with assistive tooling, other browsers, hosted Preview checks.

**SPA rewrite:** `apps/web/vercel.json` uses the rewrite from the official Vercel Vite guide (`/(.*)` to `/index.html`). Vercel serves existing static files first, so `/assets/*` keeps working; a missing asset path will return `index.html`. API project configuration is untouched. Hosted tests after push: open `<web-preview>/login`, `/student` and `/status` directly and reload; confirm `/assets/*.js` returns JavaScript.

**Bundle:** build before: `index-*.js` 655.83 kB raw / 204.77 kB gzip (about 202.5 kB measured by gzip stream), CSS 0.85 kB. An experiment with `React.lazy` for the shell, role pages, change-password and status pages gave 622.58 kB / 196.72 kB (about -5% / -4%) because MUI, React Hook Form and Zod are needed by the login page anyway. That is not material, so it was reverted and not shipped. Revisit when business pages arrive.

**Preview connectivity (still unresolved, owner-executed diagnostics).** The web client uses `fetch` with `credentials: 'omit'`, `Authorization` header only, and the API allows only configured origins. Vercel Deployment Protection is evaluated before the application: a protected deployment answers with Vercel's own 401/HTML and no application CORS headers, which differs from an application 401 (JSON error body) and from a CORS failure (a normal API response without `Access-Control-Allow-Origin`). Checklist (no secrets, no bypass):
1. `curl.exe -i https://<api-preview>/api/v1/health` from a plain shell. A Vercel authentication page or `_vercel_sso_nonce`/401 HTML means protection; a JSON health body means the API is reachable.
2. `curl.exe -i -X OPTIONS -H "Origin: https://<web-preview>" -H "Access-Control-Request-Method: POST" https://<api-preview>/api/v1/auth/login`. Expect 204 with `Access-Control-Allow-Origin` equal to the origin only if protection is off and `FRONTEND_URL` contains that exact origin.
3. In the browser DevTools Network tab on the web Preview, check whether the failing request's response is HTML from Vercel (protection), JSON (application) or blocked with no response (CORS).
4. Confirm `FRONTEND_URL` on the API Preview contains the exact web Preview origin and `VITE_API_BASE_URL` on the web Preview points to the matching API Preview.
Candidate resolutions (owner decision): (a) set the API project's Preview protection to none (simplest; exposes Preview API publicly, which is already guarded by JWT auth; weaker for unfinished work), (b) keep protection and test Preview only through an owner-authenticated browser session of both projects (no code change, cross-site cookie behaviour must be verified), (c) Protection Bypass for Automation for non-browser smoke tests only (must never be embedded in the frontend), (d) stable custom domains/aliases with Production-only exposure and staging protection policy, (e) same-origin proxying of the API through the web project (architecture change, not recommended without approval).

**Owner-observed re-verification (two screenshots):** after commit `e55a670`, the owner confirmed at 375 px that the AppBar, the main heading and the mobile drawer render correctly.

### Milestone 2, S6 status and S7-A (COMPLETE; closure recorded in S7-B below)

- S6-A, S6-B and S6-C are implemented and locally verified (commits `0333891`, `12e0342`, `5a8bc5d`, `2c14dc7`, `e55a670`). Frontend authentication is NOT yet verified on hosted Preview; hosted frontend authentication must not be considered working until the owner completes the Preview checklist.
- S7-A final regression (agent-executed on `e55a670`, local only, disposable databases only): API lint 0; unit 163/163; e2e 23/23; database integration 140/140 (9 files); `nest build` 0; `prisma validate` valid. Web: 117/117 tests, ESLint 0, `tsc -b` and Vite build 0 (only the known >500 kB chunk warning: 656.36 kB raw, 204.93 kB gzip), `npm audit` and `npm audit --omit=dev` both 0 vulnerabilities. The WARN/ERROR lines in API test output come from deliberate negative-path tests.
- Scope review against `a1743c5`: only the disposable local integration scripts (`apps/api/test/local-integration/`, two npm scripts, not part of the `nest build` output and not run on deployment), `apps/web` source, lockfile and dependencies approved in S6-B, `apps/web/vercel.json`, and documentation changed. No credentials, `.env`, `credentials.json`, database files or images are tracked.
- Remaining hosted limitations and open questions are unchanged (Web-to-API Preview connectivity, Production database and `AUTH_JWT_*`, hosted scrypt/pooler timing, rate limiting, token purge, OQ-014).

### Milestone 2, S6-C: final responsive shell hardening (IMPLEMENTED locally; not pushed)

**Owner-observed (screenshots of the disposable local environment, as reported by the owner):** desktop login renders correctly; all four roles reach their landing pages; empty-form validation and the generic invalid-credentials message render; the mandatory password-change page is reachable; the logout acknowledgement renders; the mobile login page fits 375 px; a real local login returned 200 and CORS preflight 204. Nothing beyond this list is claimed as owner-verified (password-change completion, logout-all and cross-tenant behavior were exercised only by the agent).

**Defect found from the owner screenshots (375 px authenticated shell):** the long account name wrapped to three lines, the AppBar grew taller than the fixed `Toolbar` spacer used for main content and drawers, so the AppBar covered the page heading and the first drawer item, and the title was truncated.

**Fix (`AppShell.tsx`):** the title shows `GPMP` below the `sm` breakpoint and the full name above it; the account control is a single button with `aria-label="Account menu, <full name>"` that is icon-only below `sm` and shows an ellipsized name (max 280 px) from `sm`; the toolbar items cannot wrap, so the AppBar keeps its standard height and the existing `Toolbar` spacers stay aligned. The full name and role stay in the account menu. The restricted (mandatory password change) header keeps only the title and Sign out. The change-password helper text now reads "Use 15–128 characters. Avoid commonly used passwords." (no policy change).

**Agent-executed real-browser verification** (integrated browser, disposable local API/database, synthetic fixtures `longname.a` and `longname.reset.a` with an 80-character display name were added to the local fixture; names are ASCII because the disposable cluster uses WIN1252): measured with `getBoundingClientRect`, `elementFromPoint` and keyboard activation (Enter on the focused controls):

| Width | AppBar height | Heading top | First drawer item top | Horizontal overflow | Title |
|---|---|---|---|---|---|
| 375 | 56 | 72 | 64 | 0 | GPMP |
| 768 | 64 | 88 | 72 | 0 | full |
| 1280 (permanent drawer) | 64 | 88 | 72 | 0 | full |
| 320 requested (browser pane rendered 280 px wide) | 56 | 72 | 64 | 0 | GPMP |

The heading and first drawer item are below the AppBar at every width, the account button hit-test resolves to the button, the account menu fits inside the viewport and lists the full name, role, Change password, Sign out and Sign out of all devices. The restricted header (long name user, 320/375/768) has no overflow or overlap and Sign out stays reachable. Limitation: the host browser pane could not render a true 320 px layout in the account-menu case (it measured 280 px, which is narrower, and the tool's pointer clicks were mis-targeted there, so keyboard activation was used); screenshots were not retrievable from the tool, so no image evidence is attached. jsdom cannot evaluate CSS media queries, so automated tests cover the accessible name, the menu content and the helper text, not the pixel layout.

**Automated checks:** see the S6-C commit; frontend tests, lint, build and audits were rerun after the change.

### Milestone 2, S7-B: deployment, production readiness and security review (IN PROGRESS; inspection only)

No configuration, dependency, Vercel, Production or hosted-database change was made in S7-B. Nothing here is pushed.

#### S7-A closure (owner-verified unless marked agent)

- Both Vercel Preview deployments Ready on `835ff60` (owner). SPA direct navigation and hard reload, Web Preview login rendering, and JS/CSS asset loading verified (owner). All 12 API Preview smoke tests repeated and passed (owner).
- Agent regression on the same code: API unit 163, e2e 23, database integration 140; web 117 tests (see S7-A above).
- Observed, not explained: unauthenticated `curl` of API Preview health and `OPTIONS /api/v1/auth/login` with the Web Preview `Origin` returned `302 Found`, `text/plain`, no application CORS headers. The redirect destination was not inspected. Earlier browser requests from an authenticated Vercel session succeeded. This is consistent with Vercel Deployment Protection answering before NestJS, but it is an inference until the `Location` header is read. OQ-005 stays OPEN.
- Remaining hosted limitation: hosted Web-to-API authentication is NOT verified. Local full-stack and hosted API-only authentication are verified.

#### Preview Deployment Protection (OQ-005) analysis

Facts: the web client uses `credentials: 'omit'` and an `Authorization` header only, so a Vercel SSO cookie is never sent on cross-origin `fetch`; the API CORS allows only `FRONTEND_URL` origins, without credentials. A protected API deployment therefore cannot answer a cross-site browser request issued by the web app, even from a signed-in Vercel user, unless protection is lifted for that request. Vercel's OPTIONS Allowlist (all plans) skips Vercel Authentication/Password Protection only for `OPTIONS` requests whose path starts with a listed path; the actual `POST`/`GET` still require protection to pass, so it cannot make the login call succeed on its own and does not cover Trusted IPs.

| Option | Effect | Cost / risk |
|---|---|---|
| 1. Keep both Previews protected; rely on local full-stack tests plus owner hosted API tests | No exposure change, no code change | Hosted Web-to-API auth stays unverified on Preview |
| 2. OPTIONS Allowlist `/api` only | Preflight passes | Insufficient alone; the real request is still intercepted |
| 3. Protection Bypass for Automation (non-browser smoke only) | Scriptable API checks | Secret handling; never in the frontend; does not verify the browser flow |
| 4. Unprotect API Preview | Browser flow works | Public Preview API (JWT-guarded, Swagger exposed) |
| 5. Same-origin proxy/rewrite via the web project | No CORS/protection split | Architecture change; extra hop for scrypt latency |

**Recommendation for this milestone: Option 1.** The authentication contract and CORS are already verified locally (real browser, real API, real Postgres) and the hosted API is verified directly by the owner. Merging does not require hosted Web-to-API Preview success, provided the hosted full-stack check is scheduled after Production (or a protected stable staging alias) is decided. Re-evaluate Option 4 only with explicit owner approval, and Option 5 only as a separate architecture decision.

#### Production readiness: Option A (no Production database) vs Option B

Agent-executed local probe with synthetic, random, in-memory configuration (`NODE_ENV=production`, `VERCEL_ENV=production`, no `DATABASE_URL`/`DIRECT_URL`, built `dist/main.js`, loopback only):

| Case | Result |
|---|---|
| `AUTH_JWT_*` set, no database | Starts. `GET /` 200, `GET /api/v1/health` 200, `GET /api/v1/health/db` 503 `{"status":"disabled"}`, `/api/v1/docs` and `/docs-json` 404 |
| Same: `GET /auth/me` without token | 401 sanitized |
| Same: `POST /auth/login` (valid shape) | 503 sanitized body (`{statusCode,error,message,path,timestamp}`, no database detail); cosmetic label `Internal Server Error` (OQ-024) |
| Same: `POST /auth/refresh` bogus token | 401 sanitized |
| Same: `POST /auth/logout` bogus token | 204 (idempotent, no database needed) |
| Same: CORS preflight | allowed origin echoed; other origin gets no allow-origin header |
| No `AUTH_JWT_*` | Process exits at startup (`AuthConfigError`, variable names and `missing` only, no values) |

Conclusion: `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER` and `AUTH_JWT_AUDIENCE` are REQUIRED in Production even with no database, because the authentication module is built at startup and fails closed (the whole API, including `/health`, would not boot). They must be independent Production values.

- **Option A (merge with Production DB disabled):** minimal change, Production API boots and serves root/liveness; every authentication route fails safely. Cost: Production web login cannot work, so the UI must not imply it can (OQ-024, not implemented). `/health/db` stays `disabled`.
- **Option B (separate Production database):** required for real Production authentication. Needs a new Supabase project, separate runtime/migration URLs, independent JWT secret, owner-run migration and bootstrap with their own approval gates, hosted Supavisor/scrypt timing check, and rollback plan. Not blocked by the code, blocked by provisioning and approval (OQ-003).

Recommendation: merge using Option A, treat Option B as a separate approved step before any public Production sign-in.

Required Production API environment variables (names; values to be set only by the owner, never committed):

| Variable | Value | Type |
|---|---|---|
| `AUTH_JWT_SECRET` | newly generated random secret, at least 32 bytes, unique to Production, never shared with Development | Secret |
| `AUTH_JWT_ISSUER` | a stable non-secret identifier with no whitespace, up to 128 chars (for example the Production API origin) | Config |
| `AUTH_JWT_AUDIENCE` | a stable non-secret identifier with no whitespace, up to 128 chars, distinct from Development | Config |
| `FRONTEND_URL` | exact Production web origin(s), comma-separated, no path or wildcard | Config |
| `DATABASE_URL`, `DIRECT_URL` | unset under Option A. Under Option B: separate Production credentials only | Secret |
| `NODE_ENV` | not relied on by the code on Vercel; `VERCEL_ENV=production` (set by Vercel) disables Swagger and `/health/db` | n/a |

The web Production project needs only `VITE_API_BASE_URL` (the Production API origin). The currently deployed Production API has not been changed; whether it already has `AUTH_JWT_*` set is UNVERIFIED, and merging without them makes the Production API fail to start. This is a MERGE BLOCKER (see classification).

#### Authentication resource protection

- Per-instance control: `PasswordService` allows 2 concurrent scrypt operations (N=2^17, r=8, p=1, about 128 MiB each), 8 waiting, 5 s maximum wait, then `503`. It bounds memory in one instance only; Vercel may run many instances in parallel, so it is not a global limit.
- Account lockout (D-013): 5 failures in 15 minutes lock the account for 15 minutes. It is per account, stored in the database, and protects against credential guessing for one account. It does not stop password spraying across many accounts, and an attacker can lock a known account (denial of service). Locked and unknown accounts still do dummy hashing, so the cost is the same.
- Infrastructure limit: the public routes (`login`, `refresh`, `logout`) are the costly ones (`login` performs a scrypt verification; `refresh`/`logout` cost database lookups). Vercel WAF rate limiting is available on Hobby with one rule per project (three custom rules in total), fixed window, a 10 s to 10 min window, IP or JA4 keys only, counters per region (a client spread over regions can exceed the limit). Response-status filtering needs Pro or Enterprise.
- Proposed single rule (apply to Production only after Option B, and first with action Log): path starts with `/api/v1/auth/`, key IP, 60 s window, 60 requests, action 429. Shared university NAT is the reason for a generous per-IP value rather than a lockout-style 5 per minute; the per-account lockout handles guessing. Tighten from the observed Log traffic. Not configured in S7-B; no load or lockout test was run.
- Refresh/logout abuse: tokens are random, hashed server-side, rotated, and reuse revokes the session, so guessing is infeasible; the residual risk is request volume, covered by the same rule.

#### Dependency review (OQ-014), agent-executed in `apps/api`

- `npm audit`: 10 vulnerabilities (4 low, 1 moderate, 5 high), exit 1. `npm audit --omit=dev`: 3 high (effect, `@prisma/config`, prisma only), exit 1. The web audits are 0.
- `effect` 3.20.0 (advisory GHSA-7589-6fvf-x4pw, ReDoS in `Schema.TemplateLiteral`, affected `<=3.22.0`) arrives only through `prisma` 7.10.1 -> `@prisma/config` 7.10.1 (exact pin `effect: 3.20.0`). `prisma` is a devDependency but is also an optional-by-install peer of `@prisma/client`, which is why `--omit=dev` still lists it.
- Evidence, in three separate layers: (1) runtime imports: `src/` and the compiled `dist/` contain no import of `effect`, `prisma` or `@prisma/config`; only `prisma.config.ts` imports `prisma/config` (CLI tooling). (2) Installed exposure: the package exists in `node_modules` on the build host and with `--omit=dev` via the peer chain. (3) Actual Vercel function contents: NOT inspected; whether file tracing includes it is unverified, and since nothing imports it, inclusion is not expected but is not proven.
- Exploitability: the advisory needs attacker-controlled input to `Schema.TemplateLiteral`; no code path of the application uses it, but this is stated from code inspection, not a proof of non-exploitability.
- Fix availability: `effect` 3.22.5/3.22.6 exist upstream, but Prisma 7.10.1 pins 3.20.0, the newest `prisma` dist-tag is `8.0.0-rc.45` (pre-release, major), and `npm audit fix --force` would install `prisma@6.12.0` (a downgrade/breaking change). No compatible stable fix exists without an `overrides` entry or a Prisma major upgrade. Neither was applied.
- Other findings (`minimatch`, `tmp`, `undici` via `@nestjs/cli`/`@nestjs/mau` chains) are devDependency tooling only.
- Proposed (needs owner approval, separate stage): re-check when Prisma 7.x publishes a patch that bumps `@prisma/config`; optionally test an npm `overrides` of `effect` to a fixed 3.x with the full test suite. Recommended classification: accepted limitation with rationale, not a merge blocker.

#### Classification of open items

| Item | Class | Rationale / condition |
|---|---|---|
| Production `AUTH_JWT_*` independent and set | **Merge blocker** | Without them the Production API fails at startup (verified locally). Owner must confirm before merge |
| Production uses no Development credentials; `DATABASE_URL` unset | **Merge blocker** (confirm) | Option A requires it; OQ-003 |
| Production Web/API deployments Ready after merge, rollback target known | **Merge blocker** (gate) | See post-merge below |
| OQ-003 Production database provisioning and migration timing | Required before enabling public Production authentication | Option B plan; migrations by owner, development first |
| OQ-005 Deployment Protection vs cross-origin Preview | Accepted limitation (for this milestone) | Local full-stack plus hosted API tests; revisit before Production go-live |
| OQ-020 Swagger Preview protection | Accepted limitation | Preview-only, behind Deployment Protection; Production disabled by `VERCEL_ENV` |
| Swagger Production gating | Accepted (verified) | `isSwaggerEnabled` fails closed; probe returned 404 |
| OQ-014 `effect` via Prisma | Accepted limitation (provisional) | No runtime import; fix needs override/major; owner approval for any remediation |
| Hosted Supavisor and scrypt timing | Required before public Production authentication | Verified only on Development API; measure on Production DB (Option B) |
| WAF rate limit (OQ-022) | Required before public Production authentication | One Hobby rule, Log first |
| Refresh-token retention and purge (OQ-023) | Deferred follow-up | Tokens expire (24 h, 7 d absolute); table growth only |
| Production UI notice for unavailable auth (OQ-024) | Deferred follow-up (required before announcing Production) | Option A leaves sign-in non-functional |
| Tenant guarantees vs future business endpoints | Deferred follow-up | Guards and tenant helpers exist and are tested; every Milestone 3+ endpoint must add tenant tests |
| Local fixture isolation | Accepted limitation | Scripts are outside `nest build` output, loopback-only, fail closed; not run on deployment |
| Reload signs the user out | Accepted limitation | Tokens are memory-only by design |

Merge recommendation: the milestone MAY be merged with the Production database disabled (Option A), on these conditions: the owner confirms independent Production `AUTH_JWT_*` values and the Production `FRONTEND_URL` are set (or accepts that the Production API stays unbootable until they are); no Development credential is present in Production; both Production deployments are Ready after merge; the post-merge checks below pass; and PR #5 is only marked Ready after explicit approval. Rollback: Vercel instant rollback to the previous Production deployment (`62a246a`) for both projects, no database change is involved. Post-merge checks: `GET /`, `/api/v1/health` 200, `/api/v1/health/db` 503 `disabled`, `/api/v1/docs` 404, `POST /api/v1/auth/login` safe 503, unauthenticated `/api/v1/auth/me` 401, Web root and deep-link reload (`/login`, `/status`), static assets, and CORS for the Production web origin only.

### Milestone 2, S7-C: finalization (approved decisions; agent-executed locally)

**Owner-approved decisions:** (1) Production Option A: no database in Milestone 2; (2) Production uses independent `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER`, `AUTH_JWT_AUDIENCE`; (3) Deployment Protection stays enabled on both Preview projects (OQ-005 remains open, accepted for this milestone); (4) OQ-014 accepted temporarily (3 high findings under `--omit=dev` via `prisma` -> `@prisma/config` -> `effect`; the deployed function bundle contents remain unverified); (5) no `effect` override and no Prisma upgrade; (6) deferred until public Production authentication: Production database, WAF rate limiting (OQ-022), token cleanup (OQ-023), hosted load testing, Supavisor/scrypt timing. Swagger stays off in Production (OQ-020 accepted).

**Implemented:** `VITE_AUTH_ENABLED` (D-020). When it is exactly `false` (case-insensitive) at build time, `/login` shows "Sign in unavailable" with an informational notice and no form; any other value or none keeps sign-in enabled. Protected routes still redirect to `/login`, `/status` is unchanged. Temporary network/API failures are not affected because the notice depends only on the flag, never on API responses. No backend, contract, schema or dependency change.

| Environment | Web `VITE_AUTH_ENABLED` | API variables |
|---|---|---|
| Production | `false` | `AUTH_JWT_SECRET` (new, >= 32 bytes, Production-only), `AUTH_JWT_ISSUER`, `AUTH_JWT_AUDIENCE` (independent of Development), `FRONTEND_URL` = Production web origin; no `DATABASE_URL`/`DIRECT_URL` |
| Preview | unset | unchanged (Supabase Development, existing `AUTH_JWT_*`) |
| Development/local | unset | `.env` |

The flag is read at build time, so changing it requires a redeploy of the Production web project.

**Agent-executed checks (S7-C):** web tests 122/122 (5 new: unavailable notice; form kept for unset, empty, `true` and arbitrary values), ESLint 0, `tsc -b` and Vite build 0 (known >500 kB chunk warning: 656.93 kB raw, 205.00 kB gzip). Backend source unchanged since the S7-A regression (163 unit, 23 e2e, 140 database integration), so it was not rerun.

**Final PR scope review against `origin/main` (agent):** only `apps/api`, `apps/web`, `docs/` and `README.md` changed; the single migration added is `20261216120000_create_authentication_tables`; `git merge-tree` reports no conflicts; no `.env`, credentials, database files, images, logs or keys are tracked; a scan of added lines found only synthetic test fixtures (placeholder connection strings in tests). `infra/` remains untracked and unstaged.

**Accepted limitations and open questions (unchanged unless stated):** OQ-003 (Production DB, deferred), OQ-005 and OQ-020 (accepted), OQ-014 (accepted, temporary), OQ-021 (decided: Option A), OQ-022 to OQ-023 (deferred), OQ-024 (notice implemented; the cosmetic 503 label remains), reload signs the user out, hosted Web-to-API Preview authentication unverified, hosted Supavisor/scrypt timing unverified.

**Pre-merge checklist (owner):**
1. Production API project has `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER`, `AUTH_JWT_AUDIENCE` set (Production scope only, values different from Development) and `FRONTEND_URL` equal to the Production web origin; `DATABASE_URL`/`DIRECT_URL` absent in Production scope. Verify by name in the Vercel dashboard without copying values.
2. Production web project has `VITE_AUTH_ENABLED=false` in the Production scope only (Public config); not set in Preview or Development.
3. Both Preview checks green on the final head; PR description updated; PR still Draft until you approve.

**Post-merge smoke test (Production):** API `GET /` 200; `/api/v1/health` 200; `/api/v1/health/db` 503 `{"status":"disabled"}`; `/api/v1/docs` and `/docs-json` 404; `POST /api/v1/auth/login` with a made-up body returns a sanitized 503 (no database detail); `GET /api/v1/auth/me` without a token 401; preflight from the Production web origin allowed and from another origin without allow-origin. Web: `/` and `/status` load; direct navigation and hard reload of `/login` shows "Sign in unavailable"; `/platform` redirects to `/login`; JS/CSS assets 200; Status page shows Database health as intentionally unavailable. Do not use real credentials.

**Rollback:** in Vercel, instantly roll back each Production project to the previous Production deployment (merge base `62a246a`). No database change is involved, so there is no data rollback. If only the web notice is wrong, correct `VITE_AUTH_ENABLED` and redeploy the web project.

### Milestone 2 closure (COMPLETED)

**Evidence, by source.**
- Independently verified by the agent via GitHub: PR #5 is `merged` (not draft) by the repository owner at 2026-12-19T03:21:01Z; squash commit `892fd725ac55dc68fef040806b24753fe9ba130f` (message `feat: complete Milestone 2 authentication and tenant authorization (#5)`) is the head of `origin/main`, whose parent is `62a246a`; the PR head `d74e767` had both Vercel Preview checks successful before merge. Local `main` was fast-forwarded to `892fd72`; `infra/` remains untracked.
- Agent-executed test counts (last full runs, before merge, source unchanged afterwards for the backend): API unit 163, e2e 23, database integration 140 (disposable embedded PostgreSQL only); web 122 tests, ESLint, `tsc -b` and build passed. These were NOT rerun during closure.
- Owner-confirmed (not independently verified by the agent): the Production deployments of `892fd72` and all required Production smoke tests (checklist in S7-C above) passed under Option A. The agent did not query Production and did not read Vercel Production deployment states; no Production result is claimed beyond the owner's confirmation.

**Preserved configuration and decisions:** Production Option A (no database; independent Production `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER`, `AUTH_JWT_AUDIENCE`; web `VITE_AUTH_ENABLED=false`; Swagger and `/health/db` disabled; Preview Deployment Protection on). The first Platform Admin exists only on Supabase Development. Migration `20261216120000_create_authentication_tables` is applied to Development only.

**Still open or deferred (unchanged):** OQ-003 (Production database), OQ-005 (Preview protection vs cross-origin calls, accepted), OQ-014 (`effect` via Prisma, accepted temporarily; deployed bundle contents unverified), OQ-020, OQ-022 (WAF rate limiting), OQ-023 (token cleanup), OQ-024 (cosmetic 503 label), hosted Supavisor/scrypt timing, hosted Web-to-API Preview authentication, reload signs the user out, business-rule questions OQ-009 onward.

**Milestone 3 handoff (university and academic administration; NOT STARTED).**
- Architecture: modular-monolith NestJS 12 ESM API (`apps/api/src`), Prisma 7 via `DatabaseService` (lazy client, pooled runtime URL, strict TLS), React 19 + MUI + React Router + RHF/Zod web app (`apps/web/src`). Schema so far: `universities`, `users`, `auth_session_families`, `auth_refresh_tokens`, plus the workflow component catalog; new migrations go through Prisma, applied to Development first, never automatically on deploy.
- Reusable: global `AuthenticationGuard` then deny-by-default `AuthorizationGuard` with role and tenant decorators (`src/authorization`); `/api/v1/auth/*`; `AuthRepository`/`PasswordService` (exported for user creation with the approved password policy); validation pipe and sanitized exception filter; Swagger gating; web `authSession`, `AuthProvider`, route guards, `AppShell`, shared `http.ts`; disposable local integration environment (`npm run local:integration` in `apps/api`) and the embedded-PostgreSQL integration harness; bootstrap CLI for the first Platform Admin.
- Constraints: derive `universityId` only from the authenticated user, never from the client; every Milestone 3 endpoint must declare roles and have a cross-tenant denial test; PLATFORM_ADMIN has no university; deactivate rather than delete users; password policy NFKC 15-128 and `mustChangePassword` flow already exist (reuse for created accounts); no public registration; Production has no database, so Milestone 3 features are Development/Preview/local only until OQ-003; keep Node 24, ESM `.js` imports and `void bootstrap()`.
- Delivery priority (owner): finish essential functionality efficiently, avoid unnecessary hardening and low-value optimization, and collect implementation evidence, diagrams, screenshots and technical content for the graduation Final Report as work proceeds.

## Blockers and open items

See [OPEN_QUESTIONS.md](./OPEN_QUESTIONS.md).

### S5 Preview findings (commit `da15f7d`) and Swagger asset fix

- Manual Preview verification (owner): both Previews Ready; `GET /` 200 `Hello World!`; both health endpoints 200
  with `no-store`; CORS allows the Web Preview origin and not `https://example.com`; the standardized 404 body
  has no query string, submitted values, or stack trace; `/api/v1/docs-json` returns valid OpenAPI with the
  expected paths and health schemas; Web shows Frontend Running, API Reachable, Database Connected.
- Defect: `/api/v1/docs` rendered a blank page. Network: `docs` 200, `swagger-ui-init.js` 200 (generated by
  Nest), `swagger-ui.css`, `swagger-ui-bundle.js`, `swagger-ui-standalone-preset.js` 404.
- Root cause (inferred from code and symptoms; locally the same routes return 200): `@nestjs/swagger` serves these
  files with Express static from the directory returned by `require('swagger-ui-dist/absolute-path.js')()`. That
  is a runtime-computed directory, so Vercel's file tracing packages `absolute-path.js` but not the asset files.
  Only the dynamically generated init script worked. Fix attempt 1 (``vercel.json`` includeFiles) failed the API deployment; attempt 2 uses traceable ``require.resolve`` references and was verified by the owner. See D-011.
- S5 final hosted verification (owner, commit `eb201a9`): both Previews Ready; `/api/v1/docs` renders with documented
  endpoints and response schemas; `swagger-ui.css`, `swagger-ui-bundle.js`, `swagger-ui-standalone-preset.js`,
  `swagger-ui-init.js` and `favicon-32x32.png` all 200; `/api/v1/docs-json` valid OpenAPI; regression checks
  (root, health, database health, standardized 404, query-string sanitization, strict CORS, Web status page) passed.
  **S5 COMPLETED.** Verified external behavior: the assets load on Preview after `eb201a9`. Inferred (not observed
  in Vercel build output): the cause was that file tracing did not package the runtime-resolved asset directory.
- Housekeeping: `apps/api/vercel.json` (added in `9321f46`, rejected by Vercel) was removed in `eb201a9`. The
  temporary `.vercel/`, `.env.local` and `apps/api/.gitignore` created by Vercel CLI troubleshooting were
  untracked and have been deleted; no tracked configuration was removed and nothing generated was committed.

## Milestone 3 (university and academic administration): COMPLETED

- PR #7 was squash-merged into `main` as `94806e088694a7b56c051f19eb8f0efd4cd8ba54` ("feat: Milestone 3 university and academic administration (#7)"); the docs PR #8 followed as `61bfc2f`. Production verification was completed and confirmed by the owner (Production remains Option A).
- Migration `20261219120000_create_academic_terms` was applied to Supabase Development only.
- Previously reported tests: 163 API unit, 23 API e2e, 152 database integration, 122 frontend.
- The owner collected eight screenshots: university management, university creation, mandatory password change, lecturer/student management, account creation, academic terms, date validation, Swagger (the Swagger screenshot mainly shows the authentication endpoints). The dedicated access-denied screenshot was intentionally skipped; the existing authorization tests are the evidence.

Original implementation note: migration `20261219120000_create_academic_terms` was first verified on disposable PostgreSQL. Features: university and University Admin management (Platform Admin), lecturer/student and academic term management (University Admin), web pages under `apps/web/src/features/admin`. Evidence, diagrams, test results and limitations: [reports/MILESTONE_3_EVIDENCE.md](./reports/MILESTONE_3_EVIDENCE.md). Decision: D-021. Pending: owner review, hosted Development migration, Preview verification, merge.
### Milestone 3: owner decisions and Development migration

Owner accepted the Milestone 3 decisions (temporary passwords with mandatory change, no e-mail; term statuses PLANNED/ACTIVE/CLOSED). Migration `20261219120000_create_academic_terms` was applied to Supabase Development only (verified; see section 10 of [reports/MILESTONE_3_EVIDENCE.md](./reports/MILESTONE_3_EVIDENCE.md)). Production has no database and is unchanged (Option A). The branch is pushed with a draft PR; merge awaits owner confirmation. (Superseded: merged, see above.)

## Milestone 4 (workflow component catalog and term configuration): COMPLETED

- PR #9 (branch `feature/milestone-4-workflow-configuration`) was squash-merged into `main` as `51f45501897bad2588567e2ef0214ca8a0678b0c` ("feat: Milestone 4 workflow configuration per academic term (#9)", 2026-12-19). Production verification was confirmed by the owner. Production keeps Option A (no database, authentication disabled).
- Migration `20261220120000_create_workflow_configurations` was applied to Supabase Development only (see below); Production unchanged.
- Previously reported automated results (not re-run in full after the last frontend fix; targeted frontend checks passed): API unit 166, API e2e 23, database integration 165, web 125.
- The owner collected seven screenshots: term workflow navigation, component configuration, validation, publishing, versioning, Swagger endpoints, and closed-term restrictions.
- Branch `feature/milestone-4-workflow-configuration` (historical details follow).
- Migration `20261220120000_create_workflow_configurations` was verified on disposable PostgreSQL, then applied to Supabase Development.
- Features (University Admin): read the catalog, edit a term's workflow as a draft, validate settings server-side against the catalog schema, publish (previous published version becomes SUPERSEDED), snapshot-source preview. Web page `/university/terms/:termId/workflow`. Decision: D-022. Evidence: [reports/MILESTONE_4_EVIDENCE.md](./reports/MILESTONE_4_EVIDENCE.md).
- The project snapshot tables deferred from Milestone 4 were delivered in Milestone 5.

## Milestone 5 (topic registration, projects and workflow snapshots): IMPLEMENTED, migration applied to Supabase Development; draft PR open

- Owner accepted the implementation and decisions D-023 to D-025 (2026-12-19): direct creation only when TOPIC_REGISTRATION is disabled or absent; reviewer rules D-024/OQ-016 retained; one student per project and one project per student per term; no cancellation, withdrawal, group management, notifications or advanced search in this milestone; resubmission keeps the previous preferred lecturer; CLOSED terms block approval; snapshots immutable and version pinning retained.
- Branch `feature/milestone-5-registration-projects` (from `main` at `51f4550`). Migration `20261221120000_create_projects_and_registrations`: verified on disposable PostgreSQL, then applied to **Supabase Development only** (target `bmyr...dsbp`; exactly one pending migration before apply; `migrate deploy` exit 0; `migrate status` up to date with 6 migrations; `migrate diff` datasource to schema: no difference; 7 of 7 tables exist, all with RLS enabled, 8 triggers, 0 projects/registrations, no accounts seeded). Production untouched (Option A).
- Delivered: student topic registration (pinned to the published workflow version), lecturer/admin review (approve, reject, request revision), student resubmission, atomic project creation with an immutable workflow snapshot copied from the pinned version, direct project creation by University Admin when TOPIC_REGISTRATION is disabled, role-scoped registration and project pages. Decisions: D-023 to D-025. Evidence: [reports/MILESTONE_5_EVIDENCE.md](./reports/MILESTONE_5_EVIDENCE.md).
- Tests run locally: API unit 166, API e2e 23, database integration 179 (165 + 14 new), web 127 (125 + 2). Lint, web tsc/eslint/build, API build, `prisma validate` and the schema-drift check passed (final consolidated run in the evidence file).
- Local browser smoke test (disposable PostgreSQL, synthetic data): student submitted a registration (pinned v1), v2 was published, the lecturer approved in the UI, and the project snapshot showed configuration v1 (BIWEEKLY) in the admin UI and via the API.
- Second local browser smoke test (follow-up): lecturer requested a revision (a comment is required; the UI blocked an empty comment), the student resubmitted and the history showed Submitted, Revision requested and Resubmitted; University Admin direct creation was blocked in a term with Topic Registration enabled (`DIRECT_CREATION_NOT_ALLOWED` message) and succeeded in a term with Topic Registration disabled (source "Admin created", snapshot v1 with TOPIC_REGISTRATION disabled). One cosmetic MUI warning (resubmit lecturer select) was fixed; web eslint, tsc and 127 web tests re-run: pass. The 495 earlier automated results were reused.
- Not in scope: progress reports, final documents, completion, audit logs, notifications (Milestones 6 and 7).

### Milestone 5 extension: group registration, withdrawal, cancellation, graduation eligibility (migration applied to Supabase Development)

- Owner-approved before merging PR #10 (2026-12-19). Decisions D-026 to D-028 (supersede "one student per project"). New additive migration `20261222120000_group_registration_withdrawal_cancellation` (migrations 1 to 6 unchanged: only two migration files were added since `51f4550`). **Applied to Supabase Development only** (target `bmyr...dsbp`, 6 applied and exactly 1 pending before; `migrate deploy` exit 0; `migrate status` up to date with 7 migrations; `migrate diff` datasource to schema: no difference; `registration_members` exists with RLS, `project_students.is_active`, 3 cancellation columns, WITHDRAWN in both enums, 4 new triggers, 2 active partial unique indexes, old unique index removed, all public tables have RLS; counts before and after identical: 0 projects, 0 registrations, 0 project_students, 1 user, 0 terms). Production untouched (Option A); no hosted accounts seeded.
- CLOSED-term adjustment (owner, 2026-12-19): withdrawal by the representative and cancellation by the same-university University Admin are allowed in CLOSED terms as administrative cleanup; everything else stays blocked (D-027).
- Delivered: group registration with member confirmation, student-only withdrawal, admin-only project cancellation with reason, derived graduation restriction with reusable guards (`apps/api/src/projects/eligibility.ts`), multi-student direct creation, frontend support. Evidence: [reports/MILESTONE_5_EVIDENCE.md](./reports/MILESTONE_5_EVIDENCE.md) section 12.
- Tests run locally: API unit 166, e2e 23, database integration 192 (179 + 12 + 1 CLOSED-term cleanup test; includes seven-migration replay and drift check), web 128 (final counts); oxlint, API build, web `npm run build`, prisma validate, web tsc and eslint, prettier on touched files: pass. Browser smoke tests passed (group flow, cancellation, graduated notice; then actual withdrawal with confirmation dialog, re-registration, and withdrawal in a CLOSED term).
- Owner accepted the extension (2026-12-19): group size 1 to 5 as the current application limit, decline means withdraw and register again, one active project per student per term, re-registration after withdrawal or cancellation, graduation derived from COMPLETED projects. Open questions are resolved except member replacement, which is deferred.

### Milestone 5 closure: COMPLETED

- PR #10 was squash-merged into `main` as `a268710aa27c52f9b26f470240bb189b3da0d305` (verified locally after `git fetch`; local `main` fast-forwarded to `origin/main`).
- Owner-confirmed: Production verification passed. Development migrations (7 migrations) were applied earlier. 10 screenshots were captured by the owner. 509 tests were recorded across previous verification runs; they were NOT all rerun against the final merge commit.

## Milestone 6 (workflow execution): IMPLEMENTED locally, NOT pushed

- Branch `feature/milestone-6-workflow-execution` (from `main` at `a268710`). New additive migration `20261223120000_progress_reports_and_final_documents` (NOT applied to any hosted database; Production untouched, Option A).
- Delivered: progress reports (schedule from the immutable snapshot: WEEKLY/BIWEEKLY, due day, late policy; submit, revise, lecturer approve/request revision, full version and review history) and final document submission (private file upload/download with versions and review history; snapshot allowed types and size limit; magic-byte validation; sha256). Student, supervising lecturer and read-only University Admin access in the existing project dialog. Decisions D-029 to D-032. Evidence: [reports/MILESTONE_6_EVIDENCE.md](./reports/MILESTONE_6_EVIDENCE.md).
- Deferred: project completion (M7, OQ-019; the graduation restriction is preserved and tested by setting a project COMPLETED with SQL), notifications, evaluation, audit logs, hosted file storage (owner decision OQ-020).
- Consolidated local verification: API unit 170, e2e 23, DB integration 205, web 130 (528 total), oxlint, API build, web eslint and build: pass.
- Local browser smoke test (disposable PostgreSQL, synthetic data): group project with both components; student submitted a report and uploaded a PDF; lecturer requested a revision (empty feedback blocked) and approved the document.

### Milestone 6 follow-up (owner decisions 2026-12-19)

- Owner accepted M6 functionality and verification, OQ-017 (UTC+07:00, period 1 from snapshot creation), the current document revision behavior, M7 for completion and the preserved graduation restrictions.
- Added a Supabase Storage adapter (private bucket `project-documents`, backend-only service key) next to the local driver; fail closed when neither is configured; temporary hosted limit 3 MiB (effective limit = min(snapshot, environment), shown in the UI, 413 from the API). The hosted bucket is NOT created yet (owner action, README); Production storage not configured.
- Migration `20261223120000_progress_reports_and_final_documents` **applied to Supabase Development only** (owner-authorized; target `bmyr...dsbp`; exactly that one migration was pending out of 8; `migrate deploy` exit 0; `migrate status` up to date; `migrate diff` datasource to schema: no difference; 5 tables with RLS, 3 enums, 2 triggers per table, PK/FK/check constraints present, every public table has RLS; 8 of 8 migrations finished; 0 reports, 0 documents, 0 projects, 1 user; no hosted data seeded). Production untouched (Option A).
- Verification this round: 6 new unit tests (adapter and limit) and 1 new DB test (effective limit), `activities.db-spec` 14 pass, API unit 176 pass, web projects 5 pass, oxlint, API build, web build, eslint pass. The full DB and e2e suites were not repeated (unchanged since the 528-test run). Browser checks: resubmission after revision, document v2 after revision, real PDF download, University Admin read-only, disabled components (see evidence section 8).
- Hosted verification: pending (Preview deployment, bucket creation and hosted smoke test are owner/hosted steps).

## Milestone 4 (historical verification notes)
### Milestone 4: verification and Development migration (agent-executed)

- Branch ancestry: `feature/milestone-4-workflow-configuration` descends from `main` at `61bfc2f` (includes M3 PR #7 `94806e0` and the report-materials PR #8). `npm run build` exit code 0.
- Local browser smoke test (disposable PostgreSQL, synthetic data, University Admin): catalog shown (4 components); enabled Progress Reporting and Topic Registration; invalid `dueDayOfWeek` 9 blocked (At most 7); draft v1 saved; published v1; new draft prefilled from published, saved as draft v2; published v2 (v1 superseded); snapshot-preview API returned version 2 with the expected settings. One defect found and fixed: the new draft was blank right after publish (editor now re-keyed on the published id).
- Schema consistency: all 5 migrations replayed on a disposable PostgreSQL; `prisma migrate diff` from the migrated database to `schema.prisma` produced an empty migration (no drift). Triggers, CHECKs, partial unique indexes and RLS are SQL-only and are not modelled by Prisma; they produce no diff and were kept.
- Supabase Development: target confirmed (project `bmyr...dsbp`, same project for both URLs), exactly one pending migration before apply; `prisma migrate deploy` applied `20261220120000_create_workflow_configurations`; `migrate status` up to date; `migrate diff` empty. No synthetic accounts were seeded; Production untouched.
- Local launcher (`test/local-integration/start.mjs`) now seeds the synthetic workflow catalog in the disposable database only.
- Web tsc, eslint and admin tests re-run after the UI fix: pass. The earlier 479 automated results (166 + 23 + 165 + 125) were reused.
