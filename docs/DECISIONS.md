# Architecture and Project Decisions

## D-001: Linting tooling (approved)

- `apps/api` keeps Oxlint (type-aware, NestJS 12 scaffold default) with Prettier.
- `apps/web` keeps ESLint (Vite scaffold default).
- AGENTS.md section 3 was updated accordingly.

## D-002: Milestone 0 database connectivity check

- Minimal `pg` pool (`max: 1`, lazily created, 3 s connect and 3 s query/statement timeouts, so a
  check takes at most about 6 s) running `SELECT 1`.
  Prisma and the formal schema are deferred to Milestone 1.
- Uses `DATABASE_URL` only (Supabase transaction pooler). `DIRECT_URL` is not used at runtime.
- `GET /api/v1/health/db` returns only a status; failures return 503 with
  `unavailable`, `not_configured`, or `disabled`. Driver errors are logged by code only.
- The check is disabled when `VERCEL_ENV=production` until a Production database and an
  access policy are approved.

## D-003: Database TLS (supersedes the earlier `rejectUnauthorized: false` workaround)

- The Supabase pooler presents `leaf -> Supabase Intermediate 2021 CA -> Supabase Root 2021 CA`.
  The root is a private Supabase CA that Node does not trust by default, which caused
  `SELF_SIGNED_CERT_IN_CHAIN`. Supabase documents `verify-full` with the CA downloaded from
  Dashboard > Database Settings > SSL Configuration; node-postgres takes it through `ssl.ca`.
- The Supabase Root 2021 CA (public, not a secret; SHA-256 `80:70:25:AD:â€¦:E6:CA:FA`, valid until
  2031-04-26) is embedded in `src/database/supabase-ca.ts`. Its fingerprint was matched against both
  the official Supabase download and the root presented by the pooler. Embedding avoids depending on
  file tracing in the Vercel serverless bundle.
- `src/database/database-ssl.ts`: every non-loopback host uses TLS with `rejectUnauthorized: true`,
  CA verification, and Node's default hostname verification. There is no fallback to unverified or
  unencrypted connections. Only loopback hosts (local PostgreSQL) skip TLS.
- `DATABASE_SSL_CA` (optional PEM; `\n` escapes allowed) overrides the embedded CA, for example after a
  CA rotation. An invalid value fails closed (`not_configured`), never falling back.
- `sslmode`, `sslrootcert`, `sslcert`, `sslkey`, `sslnegotiation`, and `uselibpqcompat` query
  parameters are stripped from `DATABASE_URL`, because pg-connection-string would otherwise replace
  the explicit `ssl` option. A `sslmode=disable` in the URL therefore cannot weaken TLS.
- `NODE_TLS_REJECT_UNAUTHORIZED` is not used.
- Verified against Supabase Development: verified TLS succeeds; a wrong CA is rejected
  (`SELF_SIGNED_CERT_IN_CHAIN`); connecting by IP is rejected (`ERR_TLS_CERT_ALTNAME_INVALID`).

## D-004: API prefix and CORS

- Global prefix `api/v1`; `GET /` is excluded and remains available at the root.
- `FRONTEND_URL` is a comma-separated allow-list of bare origins. Entries are trimmed; an optional
  trailing `/` is accepted. Entries with credentials, a path, a query string, a fragment, wildcards,
  non-http(s) schemes, or a malformed value are ignored (count logged, values never logged).
- Credentialed CORS is not enabled. No `*.vercel.app` wildcard trust.
- HTTP setup is shared by `main.ts` and e2e tests through `configureApp()` in `src/app.setup.ts`;
  the entry point keeps `void bootstrap()`.

## D-005: Frontend status page

- Plain `fetch` client in `src/shared/api`, feature code in `src/features/platform-status`.
- No MUI, React Router, or Axios in Milestone 0.
- API outages are reported separately from database states.

## D-006: Repository hygiene

- `AGENTS.md`, `docs/`, and `infra/` are no longer git-ignored. `infra/compose.yaml` is empty and not
  committed (Docker PostgreSQL is optional and out of scope for Milestone 0).

## D-007: Prisma and the runtime database layer (Milestone 1, S1 and S2; supersedes D-002's `pg` pool)

- Prisma `7.10.1` (`prisma`, `@prisma/client`, `@prisma/adapter-pg`) is pinned to exact matching versions. npm's
  `latest` for `prisma` is an 8.0 release candidate and is not used. Always run Prisma through npm scripts, never
  `npx prisma`, which could resolve to another major version.
- `DatabaseService` creates one `PrismaClient` + `PrismaPg` lazily per application instance; nothing connects at
  startup and the app boots without `DATABASE_URL`. Pool limits and timeouts from D-002 are unchanged; the health
  check runs `$queryRaw`. The generated client lives in `src/generated/prisma` (git-ignored, produced by
  `prisma generate` during `build`, `lint`, and tests).
- Runtime uses `DATABASE_URL` (transaction pooler). Prisma CLI uses `DIRECT_URL` (session pooler) through
  `prisma.config.ts`; the CLI never runs automatically on build, deploy, or startup.
- TLS (extends D-003): the runtime keeps `rejectUnauthorized: true` with the Supabase Root 2021 CA. For the CLI the
  schema engine uses native TLS, so `buildMigrationUrl` writes the CA to a private per-process temp file and appends
  `sslmode=require&sslaccept=strict&sslcert=<file>`; the file content is verified and removed on exit. All
  SSL-related query parameters (now including `ssl`, `sslaccept`, `sslidentity`, `sslpassword`) are stripped from
  incoming URLs so none can weaken verification.
- Verified strict CLI TLS against Supabase Development (`migrate status`); a wrong CA and a hostname mismatch are
  rejected. CRUD and interactive transactions through the transaction pooler are not yet verified.

## D-008: `workflow_component_definitions` schema and migration security (Milestone 1, S3)

- Table `public.workflow_component_definitions` (Prisma model `WorkflowComponentDefinition`) is versioned per key:
  `UNIQUE (key, version)`, `CHECK (version >= 1)`, uppercase key format, `settings_schema` must be a JSON object,
  and a partial unique index allows at most one active version per key. `is_active` defaults to `false`; a version
  switch must deactivate the old version before activating the new one inside one transaction.
- A trigger blocks value changes to `id`, `key`, `version`, `settings_schema`, and `created_at` (`IS DISTINCT FROM`).
  Its function is schema-qualified, uses `SET search_path = pg_catalog, pg_temp`, and is not `SECURITY DEFINER`.
  DELETE is intentionally not blocked. `updated_at` is Prisma-managed (`@updatedAt`); raw SQL must set it itself.
- RLS is enabled with no policies and without FORCE. `anon` and `authenticated` are revoked on this table only.
  The `REVOKE` fails loudly if a role is missing. `service_role` retains full privileges through Supabase default
  ACLs (accepted; see OQ-015, resolved: the Data API is disabled on Supabase Development). No schema-wide or default privileges were changed.
- Second migration `20261215164500_secure_prisma_migrations_table` enables RLS on `public._prisma_migrations` and
  revokes all privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role`; the owner keeps access (no
  FORCE). It is wrapped in a `to_regclass` check because Prisma creates `_prisma_migrations` in real databases but
  not in the shadow database: the unconditional version failed `migrate diff --from-migrations` with P3006.
- Both migrations use an explicit `BEGIN`/`COMMIT` (Prisma does not wrap PostgreSQL migrations). Prisma's own
  history bookkeeping lies outside that transaction: in an isolated failure test (missing `service_role`) the SQL
  rolled back completely, but `_prisma_migrations` kept an unfinished row and `migrate status` demanded
  `migrate resolve`. The Prisma error text was `current transaction is aborted`, hiding the root cause.
- Replaying these migrations on a non-Supabase PostgreSQL requires the roles `anon`, `authenticated`, and
  `service_role` to exist first (cluster-level roles; they also exist for shadow databases on the same cluster).
- Applied migrations are never edited (checksums are recorded in `_prisma_migrations`); fixes ship as new migrations.
  `apps/api/prisma/migrations/.gitattributes` pins LF line endings so `core.autocrlf` cannot alter the checksummed bytes.

## D-009: Immutable workflow component catalog seed (Milestone 1, S4)

- Seed data (version 1, `is_active = true` on creation) lives in `apps/api/src/database/seed/` (inside `src` so it compiles with `nest build`; no new dependency). `is_active` makes a definition selectable only; it enables nothing for any university.
- Definitions: `TOPIC_REGISTRATION` (`lecturerApprovalRequired` default true, `requireLecturerPreference` default true), `PROGRESS_REPORTING` (`frequency` WEEKLY/BIWEEKLY default WEEKLY, `dueDayOfWeek` ISO 1-7 no default, `allowLateSubmission` default false), `FINAL_DOCUMENT_SUBMISSION` (`allowedFileTypes` from PDF/DOC/DOCX default [PDF, DOCX], `maxFileSizeMiB` 1-50 default 20, provisional), `PROJECT_COMPLETION` (student and supervisor confirmation default true, `requireEvaluationRecorded` default false). Schemas are JSON Schema 2020-12, `additionalProperties: false`, all properties required. No automatic approval or completion is implied by any setting.
- Strategy: manual CLI (`npm run db:seed:dry-run` / `db:seed:apply` after `npm run build`), never run by build, deployment, or startup. One transaction on `DIRECT_URL` (session pooler, strict TLS) with an advisory lock; missing rows are created, identical rows are left unchanged (`is_active` ignored, never reactivated), any difference in display name, description, or settings schema aborts and rolls back everything. Never update, upsert, or delete; changes ship as a new version. Dry-run is the default, runs in a read-only transaction, and only `--apply` writes.
- Fail-closed guards: `SEED_EXPECTED_PROJECT_REF` (passed in the command environment, never stored) must match both `DIRECT_URL` and `DATABASE_URL`; Supabase pooler host and port 5432 only; refuses `NODE_ENV=production` and any Vercel environment. There is no loopback exception. Output contains only masked identifiers, keys, versions, and outcomes.
- Unit tests use a mock transaction: they verify the logic, transaction usage, and error propagation, not real database rollback. Real database behavior is verified at the apply gate and in S6.
- Settings validation is implemented in Milestone 4 by a small hand-written validator (no Ajv); see D-022.
- The advisory lock statement must cast its result (`pg_advisory_xact_lock(...)::text`): Prisma `queryRaw` fails with P2010 on the `void` result. The guard requires both `DIRECT_URL` (session pooler, 5432) and `DATABASE_URL` (transaction pooler, 6543) to match the expected project reference.

## D-010: API foundation: Swagger, validation, error handling (Milestone 1, S5)

- Dependencies: `@nestjs/swagger@12.1.3`, `class-validator@0.15.1`, `class-transformer@0.5.1` (exact versions; audit baseline unchanged).
- Swagger at `/api/v1/docs` and `/api/v1/docs-json` with explicit decorators and bundled assets (no CDN, no compiler plugin). Gating fails closed: on Vercel only `VERCEL_ENV` preview/development enable it (`production` never); outside Vercel `NODE_ENV` development/test or `SWAGGER_ENABLED=true`. The first Preview (`da15f7d`) returned 404 for the static UI assets; fixed in D-011 and verified by the owner on Preview for `eb201a9`.
- Validation: global pipe with whitelist, forbidNonWhitelisted, forbidUnknownValues, and no implicit conversion (use explicit `@Type`/`@Transform`). Responses list `{field, rules}` only, never submitted values.
- Errors: global filter returns `{statusCode, error, message, path, timestamp}` with static client-safe messages by status (HttpException message strings are not trusted), pathname without query string, and a generic 500. No request ID and no new logging framework. Nest returns 404 (not 405) for unmatched methods.
- Health 503 bodies and `no-store` are preserved by a controller-scoped filter that passes through only `HealthUnavailableException`.

## D-011: Make Swagger UI assets traceable for the Vercel function (Milestone 1, S5)

- `apps/api/src/config/swagger.ts` calls `resolveSwaggerUiAssets()` (literal `require.resolve` of the required `swagger-ui-dist` files) so Vercel's file tracing packages them. No CDN, no new dependency, no deployment architecture change; gating and `main.ts` are unchanged.
- A `vercel.json` `functions["src/main.ts"].includeFiles` attempt (commit `9321f46`) was rejected by Vercel (`unused_function`: the pattern matches no function for the detected NestJS entry), so the API Preview deployment failed. It was removed.
- Asset routes use the same Nest static middleware, so they stay unavailable wherever Swagger is disabled (verified locally with `VERCEL_ENV=production`).
- The root cause is inferred, not observed in Vercel build output. The fallback below was not needed (assets verified on Preview). Fallback if assets regress: build-time copy into a traced location served via `customSwaggerUiPath` (requires approval).- Verification (owner, Preview, `eb201a9`): Swagger UI renders with endpoints and schemas, all five UI assets return 200, and `/api/v1/docs-json` is valid. Verified: the behavior on Preview. Inferred only: the Vercel file-tracing root cause.

## D-012: Database integration tests on disposable embedded PostgreSQL (Milestone 1, S6)

- Strategy: `npm run test:db` (`apps/api/vitest.config.db.ts`, specs `test/db/*.db-spec.ts`) starts its own PostgreSQL through the pinned devDependency `embedded-postgres@17.12.0-beta.19` (PostgreSQL 17.12, matching Supabase Development). It is independent of `npm test`, `npm run test:e2e` and the Vercel build; test code and binaries are outside `tsconfig.build.json` and not in `dist`.
- Isolation: global setup creates a private temp directory (`gpmp-pgtest-*`), a dynamically allocated loopback port and harness-only roles, and shares the cluster info with the specs. Every connection and every Prisma CLI run passes `assertHarnessUrl()`: exact host `127.0.0.1`, exact cluster port, harness user, harness-created database name (`gpmp_test_<hex>`), no URL parameters; the server identity is confirmed once via `data_directory`. Connection variables (`DATABASE_URL`, `DIRECT_URL`, `PG*`, `SEED_*`) are removed from the test environment and from the Prisma subprocess; dotenv loading is pointed to a nonexistent file. Teardown stops the server and removes only its own temp directory (a fallback kills only the PID from its own `postmaster.pid`).
- Supabase compatibility in the harness: roles `anon`, `authenticated`, `service_role` (BYPASSRLS) exist and default privileges grant new public tables to them, as on Supabase, so migration 2's REVOKE is meaningful. Tables are owned by an unprivileged owner role.
- Coverage: unmodified replay of both migrations; schema, CHECK/unique/partial-unique constraints, indexes, the single immutability trigger (only the rules in migration 1), RLS (enabled, not forced, no policies) and ACL, including effective privileges under `SET ROLE`; migration 2 with and without `_prisma_migrations` (with permissive table, PUBLIC and column grants); a real `prisma migrate deploy`/`status` on a fresh database; the real seed core through `createPrismaSeedDatabase` (create, dry-run, idempotency with unchanged IDs/timestamps, inactive definition preserved, conflict rejected before writes, rollback after real writes via injected failure and via a DB constraint violation, concurrent runs on two connections synchronized through `pg_stat_activity`); `DatabaseService` lazy creation, reuse, pool size, destroy/reconnect; the real `assertSeedTarget` still refusing loopback.
- Runtime-adjacent change: the inline Prisma adapter in `seed/run.ts` was moved unchanged to `seed/prisma-seed-database.ts` (`createPrismaSeedDatabase`) so tests exercise the real adapter. CLI guards are untouched.
- Limitations: loopback connections are plain (the existing `resolveSsl` rule), so Supabase TLS, the pooler and the hosted environment remain hosted/manual checks. `embedded-postgres` is a beta build; its `@embedded-postgres/windows-x64` postinstall (`hydrate-symlinks.js`) is not run by npm here and the binaries work without it on Windows; Linux/macOS CI behavior is not verified. `npm audit` is unchanged at 10 findings (same packages, advisories and severities as the documented baseline; see PROJECT_STATUS.md), tracked in OQ-014.
- Verification: implementation commit `076fc8d`; local results 95 unit, 23 e2e, 27 database integration tests (three consecutive runs), lint, build and `prisma validate` passed. Owner-verified hosted Preview regression on `076fc8d` passed (root, health, health/db with `no-store`, Swagger UI and assets, `docs-json`, standardized 404, CORS, Web status page). Embedded PostgreSQL coverage does not replace hosted Supabase TLS/pooler verification.


## D-013: Milestone 2 authentication decisions accepted after S0 validation (Milestone 2, S1)

- Library: exactly `@nestjs/authentication@1.0.0` (pinned, no range) with its scrypt `PasswordHasher`. `@nestjs/jwt` and other authentication frameworks are not used unless separately justified and approved. Supabase Auth is not used.
- Token transport: access and refresh tokens are kept in browser memory only, with single-flight refresh. No localStorage, sessionStorage, persistent cookies or reverse proxy in Milestone 2. A reload discards the in-memory credentials, so the browser can no longer present them and the user must sign in again (accepted limitation). A reload does NOT revoke anything on the server: the session family and its refresh tokens stay valid until they expire (24 hours per token, 7 days per family) or are revoked by logout, logout-all, a password change or deactivation. Explicit logout is the only way a user ends a session server-side. A same-origin proxy with HttpOnly cookies or a same-site custom domain are future options.
- Lifetimes: access 15 minutes, refresh 24 hours, absolute session 7 days (constants in `src/config/auth-config.ts`, not environment-configurable).
- JWT: HS256 pinned, explicit issuer and audience, a separate signing secret per environment. Variables: `AUTH_JWT_SECRET` (Secret), `AUTH_JWT_ISSUER` and `AUTH_JWT_AUDIENCE` (Config). `loadAuthConfig()` rejects missing, whitespace-containing, under-32-byte, low-diversity or placeholder-like secrets; errors name variables only, never values. The Production secret is configured manually by the owner before the Milestone 2 merge; Production database readiness is reviewed at the pre-merge gate.
- Lockout: 5 failed attempts within 15 minutes, then a 15-minute lockout (atomic counters in the database).
- Password hashing: scrypt N=2^17, r=8, p=1 unchanged; at most two concurrent hashing operations per instance initially. A bounded queue or rejection strategy and hosted performance verification are required later.
- Sessions: a `sid` claim and durable session-family validation on every authenticated request. Role, tenant and account state come from server-side database state, never from token claims.
- Not started in S1: `AuthenticationModule`, the global guard, endpoints, password service and stores are not activated; the API starts without authentication variables.

### Requirements recorded for later stages

- The real Prisma authentication store must pass the official `authenticationStoreContract` suite, including concurrency.
- Test refresh races against logout, logout-all, password change, user deactivation and university deactivation; no revoked session may become usable through a concurrently issued or saved token.
- Evaluate a monotonic integer session version instead of relying only on second-resolution JWT timestamps; finalize in the S2 schema review.
- No redundant ownership columns in refresh-token tables, or enforce consistency with database constraints.
- Preserve public root and health endpoints, standardized errors, CORS, Swagger gating and Production database-disabled behavior; fail closed with explicit, non-leaking database and authentication configuration errors.
- Never use an in-memory authentication store in a hosted environment.
- Vercel WAF rate limiting is deferred until the subscription plan and rule limits are confirmed; nothing is purchased or upgraded.
- `@nestjs/mau` is not removed in S1. OQ-014 stays open; the `effect` advisory (via `prisma` -> `@prisma/config`, a devDependency) has not been checked against an actual deployment bundle and must not be described as absent from the deployed runtime.

## D-014: Authentication schema, session versioning and database security (Milestone 2, S2-A)

Status: implemented locally and verified only on disposable embedded PostgreSQL; not applied to any hosted database. Migration `20261216120000_create_authentication_tables`.

**Tables (exactly four):** `universities`, `users`, `auth_session_families`, `auth_refresh_tokens`. No academic, workflow, audit-log or other Milestone 3+ tables.

**Tenant identity (PostgreSQL-enforced):** `user_role` enum (four roles); CHECK `(role = 'PLATFORM_ADMIN') = (university_id IS NULL)`; globally unique `users.email` and `universities.code`, both CHECKed as already normalized (trimmed, lower case; the application normalizes the same way before writing); `users.university_id` FK `RESTRICT`. Accounts and universities are deactivated, never deleted (`is_active`). PLATFORM_ADMIN gets no implicit access to tenant academic data; that is a service-level rule.

**Session versioning.** `users.session_version` is a monotonic integer starting at 1 (CHECK >= 1). A session family stores the version current at login (`auth_session_families.session_version`, immutable). A family is *usable* only while ALL hold, evaluated from database state on every authenticated request and every refresh (never from token claims): `revoked_at IS NULL`, `now() < expires_at`, `family.session_version = users.session_version`, `users.is_active`, and the user's university (if any) is active. Raising the user's version therefore invalidates every family at once without enumerating them; `revoked_at` is still written for evidence and per-family logout. Second-resolution JWT `iat`/`session_valid_after` is not used. The `sid` access-token claim equals `auth_session_families.session_id`; the access token carries no authority beyond identifying the session.

**Database triggers (defense in depth, not a substitute for service logic):**
- `users`: `session_version` can never decrease; changing `password_hash`, `role`, `university_id`, or deactivating requires raising `session_version` in the same UPDATE (a service that forgets to end sessions fails).
- `universities`: deactivating raises `session_version` of all its users in the same transaction.
- `auth_session_families` insert: locks the user row `FOR SHARE` and requires an active user and university and `session_version` equal to the user's current one. Updates may only set `revoked_at`/`revoke_reason`, which are write-once.
- `auth_refresh_tokens`: `expires_at` must not exceed the family's; only `used_at` may change, once.

**Package contract mapping (`@nestjs/authentication@1.0.0`).** `RefreshTokenRecord` fields map as: `id` (SHA-256 base64url digest, never the token) -> `auth_refresh_tokens.id`; `familyId` -> `auth_session_families.id` (string, 16-64 URL-safe chars; the package generates 22-char base64url); `userId` and `familyExpiresAt` are read through the family (no redundant ownership or expiry columns on tokens); `claims` -> `auth_refresh_tokens.claims` (jsonb, per token, because the package lets a refresh replace them); `usedAt` -> `used_at`. Optional fields must be returned as `undefined`, not `null`. The family row cannot be created by the package (it never calls the store with a family): the S3 store creates it on the first `saveRefreshToken` of an unknown family from `userId`, `familyExpiresAt`, `createdAt`, and the `sid` and expected user session version (`sv`) that the login flow puts in the token claims.

**Requirements for the S3 store (transactional boundaries):**
1. `markRefreshTokenUsed`: one conditional `UPDATE ... SET used_at WHERE id = $1 AND used_at IS NULL AND <family usable>` (join family and user as above); returns true only for the winner. A refresh of a revoked or obsolete family therefore cannot succeed even with a token saved concurrently.
2. `saveRefreshToken`: single transaction; insert the family if missing (trigger locks the user row and validates active state and version), verify the existing family belongs to `record.userId`, insert the token. A token saved for a revoked family is accepted (the package saves the successor before spending the old token) but is unusable because usability is decided by the family.
3. `revokeRefreshTokenFamily`: idempotent `UPDATE ... SET revoked_at = now(), revoke_reason = ... WHERE id = $1 AND revoked_at IS NULL`; works for families whose later tokens arrive afterwards.
4. `revokeUserRefreshTokens` (logout-all), password change, user deactivation: ONE transaction that raises `users.session_version` and sets `revoked_at` on the user's open families. The user-row update takes the row lock that serializes against concurrent family creation.
5. Authenticated requests load user + university + family by `sid` in one query and compare versions; any mismatch is a 401 without detail.

**Concrete races covered by the design (the first two and the token CAS are executed by the database tests):**
- *Login vs logout-all/password change:* family insert and version bump lock the same user row. Bump first: the insert fails the version check. Insert first: the bump waits, commits, and the family is obsolete (version lower than the user's).
- *Refresh vs logout-all/deactivation:* the successor may be saved, but `markRefreshTokenUsed` requires a usable family and matching version, so the new pair is never issued as valid; requests with the new access token fail the sid/version check.
- *Parallel refresh with the same token:* the conditional `UPDATE` has exactly one winner; the losers get `reused` and the family is revoked (package behavior).
- *Refresh vs logout:* `revoked_at` is checked in the same conditional write as the consumption.
- *University deactivation vs login or refresh:* deactivation raises all user versions in its transaction and the family insert/usable checks include the university's state.

**Database security.** All four tables: RLS enabled (not forced), no policies, `REVOKE ALL` from PUBLIC, `anon`, `authenticated` AND `service_role` (stricter than the catalog table, D-008), and the same for the six trigger functions. No Data API exposure and no client-facing policies are introduced. The backend connects with the table-owning role (Supabase `postgres` or the migration owner), which is not subject to RLS (RLS is not forced) and keeps full privileges: PostgreSQL has no row-level protection against that role, so all tenant isolation of application queries comes from explicit tenant scope in backend services (derived from the authenticated user, not from client input). The database guarantees the invariants above (role/university consistency, version monotonicity, family binding); the backend adds per-query tenant filters, role checks and cross-tenant relation validation. If the real backend role differs from the owner or has BYPASSRLS, it must be verified at the S3 hosted gate.

**Referential actions.** Every FK is `ON DELETE RESTRICT ON UPDATE RESTRICT`: users and sessions are never cascaded away, so revocation and reuse evidence is retained until an explicit, reviewed purge policy exists (`EXPIRED_PURGE` is reserved as a reason, nothing purges yet).

**Lockout and must_change_password.** The `users` table holds `failed_login_attempts`, `first_failed_login_at`, `locked_until` (CHECK: attempts > 0 requires `first_failed_login_at`), updated atomically by the login service in S4. `must_change_password` and `password_changed_at` are stored now; the flag is enforced in S4/S5 by a global guard that blocks every route except change-password, logout and `me` while it is true. It must not be shipped without that guard.

**Known limitations / risks:** `lower()` follows the database collation, so non-ASCII email case folding must be normalized identically in the application; triggers add a small cost per write and are not a replacement for service logic; refresh-token and family rows grow without a purge job (retention policy approved: keep used tokens and revoked or expired families until family expiration plus 30 days; the job is deferred and needs its own migration); the migration is applied to Supabase Development (S2-B), where the backend role is the table owner `postgres` (not superuser, BYPASSRLS) and the ACL/RLS results match the local ones; the real store must still pass the package contract suite (S3) with a test-only adapter that provisions the users and families the suite invents.

## D-015: Authentication services, token store and endpoints (Milestone 2, S3)

Status: implemented and committed locally; verified only on disposable embedded PostgreSQL and in an isolated application context. `AuthModule` is NOT imported by `AppModule` and no route is active in `main.ts`, Preview or Production; activation, the global guard and deny-by-default authorization are S4. No hosted database was touched and no migration was added.

**Modules (`apps/api/src/auth`).** `AuthModule` (`AuthenticationModule.forRootAsync` with `globalGuard: false`, configuration from `loadAuthConfig`, scrypt N=2^17 r=8 p=1), `AuthController` (thin), `AuthService` (use cases), `AuthRepository` (login, lockout, principal and password SQL), `PrismaRefreshTokenStore`, `JwtAuthProvider` (extends `JwtBearerProvider`), `PasswordService` (package `PasswordHasher` plus a concurrency limiter), password policy and blocklist, `no-store` middleware. A missing or weak `AUTH_JWT_*` value stops module construction (fail closed). The store registers itself in `AuthenticationStorage`; there is no in-memory fallback, and a test asserts the registered refresh-token store is the Prisma one.

**Endpoints (`/api/v1/auth`, all responses `Cache-Control: no-store`, including validation, guard and parser errors; errors use the standard error body).**

| Endpoint | Auth | Success | Errors |
|---|---|---|---|
| `POST /login` `{email, password}` | public | `200 {accessToken, refreshToken, tokenType:"Bearer", expiresIn, user{id,email,fullName,role,universityId,mustChangePassword}}` | `400` invalid body; `401` generic for unknown email, wrong password, inactive user or university, active lockout and a login that lost a race with a password change or deactivation; `503` database or password capacity unavailable |
| `POST /refresh` `{refreshToken}` | public | `200 {accessToken, refreshToken, tokenType, expiresIn}` (rotation) | `400` malformed body; `401` invalid, expired, revoked, obsolete or reused token; `503` |
| `POST /logout` `{refreshToken}` | public | `204`, idempotent, revokes the token's family | `400` malformed body; `503` |
| `POST /logout-all` | bearer | `204`: raises `session_version`, revokes every open family | `401`; `503` |
| `GET /me` | bearer | `200 {id,email,fullName,role,universityId,mustChangePassword}` read from the database | `401`; `503` |
| `POST /change-password` `{currentPassword,newPassword}` | bearer | `204`: new hash, `session_version` + 1, `must_change_password` cleared, ALL families revoked (including the caller's; the client signs in again) | `400` body or policy (`details` lists rule names only: `minLength`, `maxLength`, `commonPassword`, `containsAccountInfo`, `sameAsCurrent`); `401` stale session or account changed meanwhile; `403` wrong current password (counted as a failed attempt) or active lockout; `503` |

There is no registration and no administrative or tenant endpoint. Responses never contain passwords, hashes, refresh-token digests, `session_version` or raw entities. The refresh token is the only credential in a response body and is never logged. `must_change_password` is returned in the identity; enforcing it globally is S4.

**Decisions taken in S3 that need owner confirmation:** (1) a wrong current password on change-password is `403`, not `401`, so the client can tell it from an expired session; (2) a locked login is the same generic `401` as any other failure (no `423`/`429`, no lockout disclosure); (3) a password change ends the current session too, so "fresh authentication" is the re-verification of the current password within a current-version session; (4) the blocklist is project-written (below); (5) a refresh that fails (lost consumption, reuse, expiry, revoked or obsolete family) revokes the family with `revoke_reason = UNSPECIFIED`: the package reports all of these alike, so reuse is never asserted without evidence (the S3 hardening patch replaced the earlier `REUSE_DETECTED` label).

**Password policy.** 15 to 128 Unicode code points after NFKC normalization (the same normalization the hasher applies), no composition rules. Local blocklist (`password/common-passwords.ts`, no external service, no password ever transmitted): rejects passwords made only of weak base words (case, digits and punctuation ignored), repeated short units, straight character sequences, application terms, and the account's email local part, full name or university code (terms of at least four characters). Provenance and licence: the word lists were written by the project team (generic English words and keyboard rows), nothing is copied from breach corpora or third-party "top N" lists, so there is no external licence; the project licence applies. It is a deliberately small guard, not a breach-corpus check; a corpus-based list remains a possible later upgrade. Existing hashes are verified with the cost stored in the hash; the PasswordService limits scrypt (about 128 MiB each) to 2 concurrent operations per instance with at most 8 waiters for at most 5 s, then `503`. Unknown, inactive, locked or oversized-password attempts run a dummy verification with the same cost to reduce timing differences. Hosted scrypt performance and the Vercel memory/duration fit are still unverified.

**Login and lockout.** Normalized (trimmed, lower-cased) email lookup; no lock or transaction is held while scrypt runs. After a correct password, `completeLogin` is one conditional UPDATE (`session_version` equals the version the verified hash belonged to, user and university active, not locked) that also resets the counters; if it fails the login is refused. Only then are tokens issued with claims `{sid, sv}`; the first `saveRefreshToken` re-checks version and state under row locks. A password change, logout-all or deactivation that commits between verification and issuance therefore cannot yield a usable session. `recordFailedLogin` is one atomic UPDATE: a failure outside the 15 minute window restarts the count at 1, the 5th inside it sets `locked_until = now + 15 minutes`, and while a lock is active nothing is written (so attempts never extend a lock). The lock ends by time; a success resets the counters.

**Authenticated requests.** The package verifies signature, HS256, `iss`, `aud`, `typ` and `exp`. `JwtAuthProvider` then requires a UUID `sub`, an opaque `sid` and an integer `sv >= 1` and loads the family by `sid` joined to the user and university in one query: `sub` must own the family, `sv` must equal the family's version, and the session must be usable (D-014). Role, tenant, name and `must_change_password` come only from the rows; extra claims such as `role` are ignored. Database failures become `503`, never a pass.

**Store design (`PrismaRefreshTokenStore`).** Lock order everywhere: university, user, family, token (shared locks `FOR SHARE` on the first three for decisions; writes follow the same order). All statements are raw SQL so every timestamp is bound as an ISO-8601 UTC string and read as epoch milliseconds: the Prisma pg adapter otherwise misreads `timestamptz` unless the session time zone is UTC, which a pooler does not guarantee and the local cluster (Asia/Bangkok) does not provide. The disposable test database is set to `Pacific/Kiritimati` (+14) to keep that regression visible.
- `saveRefreshToken` (one transaction): validates identifiers, dates and expiry order; locks the family. Unknown family: it is created only inside the login flow's `withNewSession({userId, sid, sv}, ...)` grant (an `AsyncLocalStorage` scope around `tokens.issue()` that exists only after credentials were verified and the account revalidated), and only for a record whose user, `sid` and `sv` match the grant; refresh runs outside any grant, so a successor is rejected (`RefreshTokenRecordError`) however soon after issuance it is saved. The earlier timing heuristic was removed. The store then locks the user, requires an active account and the current `session_version` (else `SessionNotCreatableError`, which login maps to `401`), and inserts the family (`ON CONFLICT DO NOTHING`, then re-locks). A late successor can therefore neither create nor resurrect a family. Existing family: owner, family expiry and `sid`/`sv` must match (immutable), then the token is inserted; a revoked family accepts it (the package saves the successor before spending the old token) but it can never be used.
- `markRefreshTokenUsed` (one transaction): reads the token's family and user, locks university, user and family `FOR SHARE`, requires a usable family, then `UPDATE ... SET used_at ... WHERE used_at IS NULL`; `true` only when exactly one row changed. A concurrent revocation or version bump either commits first (and is seen) or waits for this transaction.
- `isRefreshTokenFamilyRevoked`: lock-free advisory read; missing, revoked, expired, obsolete or inactive all answer `true`. `markRefreshTokenUsed` is authoritative.
- `revokeRefreshTokenFamily`: conditional write-once UPDATE; the reason comes from an `AsyncLocalStorage` scope set by the service (`LOGOUT`, `LOGOUT_ALL`; default `UNSPECIFIED`, also used by refresh failures). `revokeUserRefreshTokens`: one transaction that raises the user's version and revokes open families.
- Expiry compatibility: the package sets `familyExpiresAt = now + 7d` and `expiresAt = min(now + 24h, familyExpiresAt)`; both satisfy the schema CHECKs (family within 7 days of creation, token not after its family). The store clock is injectable only for tests.

**Concurrency evidence (disposable PostgreSQL, four independent connection pools).** The official `authenticationStoreContract` suite (5 cases plus the concurrency cases, `concurrent: true`) passes against the real store in two arrangements (one pool; four independent stores); the adapter only maps fixture ids to UUIDs and provisions users and families. Own tests cover: 8 parallel refreshes of one token (at most one success, family revoked afterwards, no usable survivor); refresh racing logout, logout-all, password change, user deactivation and university deactivation (4 rounds each); login racing password change and deactivation; 12 parallel failed logins (exactly 5 counted, one lock); failures racing a success; controlled races where a raw connection holds an uncommitted version bump or revocation while the store call must wait and then fail (first-token save, `markRefreshTokenUsed`); late successor after revocation; missing, expired and mismatched families.

**S3 hardening patch (after the owner's source review).** (1) `markRefreshTokenUsed` re-checks the individual token's `expires_at` against the clock read after the row locks are acquired, so a token that expired while waiting for a lock is not consumed even when its family is usable. (2) `changePassword` runs one transaction in the order user row (`FOR UPDATE`), then the requesting family (`FOR SHARE`, found by `sid`) and, under those locks, re-validates family ownership, family and user version equal to the verified version, non-revoked, non-expired, active user and university, and no active lockout (`locked` answers `403`, anything stale `401`); scrypt still runs outside any lock. (3) Family creation requires the server-side `withNewSession` grant (see Store design); the contract suite is unaffected because its adapter provisions families itself. (4) `recordFailedLogin` is bound to the `session_version` observed with the checked credentials, so a failure verified against an old password never alters the lockout state of the new one (a bump during the attempt, e.g. logout-all, can therefore discard a genuine failure; accepted). (5) Revocation reasons: see decision 5 above. (6) Raw password input limit is one shared constant (`MAX_RAW_PASSWORD_LENGTH` = 1024 UTF-16 units) for login `password`, `currentPassword` and `newPassword`; the approved policy is on the NFKC-normalized length (15-128 code points), which can be larger (compatibility expansion) or smaller (composition) than the raw length, so a password accepted by change-password can always be submitted to login. The future Platform Admin bootstrap CLI must apply the same `checkNewPassword` policy, NFKC normalization and `PasswordService` hashing, and must not impose a different length rule.

**Remaining S4 prerequisites and risks.** Import `AuthModule` into `AppModule` only with the application-wide guard and deny-by-default; enforce `must_change_password`; Platform Admin bootstrap (no committed credentials); `JwtAuthProvider` and the guard on Production stay fail-closed without database and secrets; configure per-environment `AUTH_JWT_*` (owner); Swagger bearer documentation is gated like the rest of Swagger; per-IP rate limiting and the Vercel WAF gate stay open; hosted scrypt latency/memory verification; the purge job (retention policy in D-014/S2-B); change-password and the cached-per-request principal re-read the database each request (one extra query per call, accepted). OQ-014 stays open.


## D-016: Global authentication, deny-by-default authorization and tenant scope (Milestone 2, S4)

**Wiring.** `AuthModule` (imported by `AppModule`) registers two `APP_GUARD`s, once and in this order: the package `AuthenticationGuard` (module option `globalGuard: false` plus an explicit `useExisting` registration so the order is ours) and `AuthorizationGuard`. Routes never add either guard. The authorization guard also refuses (401) any non-public route where no principal was attached, so a wrong order fails closed. Swagger UI/JSON are Express routes mounted by `SwaggerModule.setup`, outside Nest guards; they stay gated only by `isSwaggerEnabled` (Development/Preview) and are verified separately. Bearer auth is documented in the OpenAPI document (Development/Preview only).

**Policy conventions** (`src/authorization`). Every route declares exactly one of `@PublicRoute()` (skips authentication; also applies the package `Public()`), `@Authenticated()` (any active user) or `@Roles(...)` (exact allowlist of PLATFORM_ADMIN, UNIVERSITY_ADMIN, LECTURER, STUDENT). Method metadata replaces class metadata. No policy, several policies at one level, an empty/unknown role list, a non-HTTP context, or the package `Public()` alone are all denied (403). The role comes only from the database-loaded principal. No role inheritance and no PLATFORM_ADMIN bypass. `@AllowWhenPasswordChangeRequired()` marks the only routes open to accounts with `must_change_password`.

**must_change_password.** Evaluated per request from the database-loaded principal (so a flag set after token issuance applies immediately). Allowed: `GET /auth/me`, `POST /auth/change-password`, and logout (`POST /auth/logout` is public by refresh token). Everything else, including `logout-all`, answers 403. Login and refresh never clear the flag; only a successful password change does (it revokes all sessions, so the user signs in again). Owner decision pending: whether `logout-all` should also be exempt (currently restricted, as only me/change-password/logout were approved). The generic 403 body does not distinguish this case.

**Tenant scope.** `tenantOf(principal)` returns `{universityId}` for UNIVERSITY_ADMIN/LECTURER/STUDENT and throws 403 for PLATFORM_ADMIN or a missing university; `@CurrentTenant()` applies it to the request principal. Rules for every future tenant-owned query: take the tenant only from `tenantOf`/`@CurrentTenant()`; build filters with `scopeToUniversity(tenant, where)` (the tenant overwrites any client `universityId`); on reads by id use `assertInTenant` (a foreign record is 404, not 403, to avoid revealing existence); writes use scoped `updateMany`/`deleteMany` and treat count 0 as 404; never read `universityId` from body, query or path as authorization. Platform-level access must be a separate explicit policy, never an implicit bypass. Test-only controllers live under `test/`, not `src/`.

**Route matrix.**

| Route                                                   | Policy                        | must_change_password |
| ------------------------------------------------------- | ----------------------------- | -------------------- |
| `GET /` , `GET /api/v1/health`, `GET /api/v1/health/db` | `@PublicRoute()`              | n/a                  |
| `POST /auth/login`, `/auth/refresh`, `/auth/logout`     | `@PublicRoute()`              | n/a                  |
| `GET /auth/me`, `POST /auth/change-password`            | `@Authenticated()`            | allowed              |
| `POST /auth/logout-all`                                 | `@Authenticated()`            | allowed (D-017)      |
| Swagger `/api/v1/docs`, `/docs-json`, assets            | middleware, environment-gated | n/a                  |

**Configuration.** Every environment needs `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER`, `AUTH_JWT_AUDIENCE`; startup fails closed (`AuthConfigError`) without them, including Production without a database (health `disabled` behavior unchanged). Tests use synthetic values from `test/synthetic-auth-env.ts`.

**Owner decisions requested:** `logout-all` exemption (above); 403 vs 404 for tenant mismatch (404 chosen); the 403 for restricted accounts carries no machine-readable code.


## D-017: First Platform Admin bootstrap CLI and S4 finalizations (Milestone 2, S5)

**Status:** implemented locally; owner approval required before the real Development account is created.

**S4 finalizations (owner-approved).**

- `POST /auth/logout-all` is now also allowed while `must_change_password` is true (alongside `me`, `change-password` and `logout`).
- Cross-tenant resource access answers **404**; insufficient role or missing tenant authorization answers **403**.
- The 403 for a restricted account carries the stable machine-readable `code` `PASSWORD_CHANGE_REQUIRED`. The standardized body keeps `statusCode`, `error`, `message`, `path`, `timestamp`; `code` is an optional extra field present only on coded exceptions (`src/common/error-codes.ts`).

**Bootstrap CLI** (`apps/api/src/database/bootstrap/`, runs from `dist`, never started by build, deployment or application):

```text
SEED_EXPECTED_PROJECT_REF=<dev-project-ref> npm run db:bootstrap-admin:dry-run   # default, no writes
SEED_EXPECTED_PROJECT_REF=<dev-project-ref> npm run db:bootstrap-admin:apply     # after explicit owner approval
```

- Target safeguards are the seed guard (`assertSeedTarget`): refuses `NODE_ENV=production`, any Vercel variable, a missing or mismatched `SEED_EXPECTED_PROJECT_REF`, a non-Supabase-pooler host, `DIRECT_URL` not on the session pooler (5432), `DATABASE_URL` not on the transaction pooler (6543). Strict TLS as in the seed. No loopback exception. No JWT settings are needed.
- Input is interactive only: email, full name, then (apply only) the typed phrase `CREATE PLATFORM ADMIN`, the password and its repetition without echo. A non-TTY stdin is refused for passwords. Nothing sensitive is read from arguments, environment, files or logs; the only argument accepted is `--apply`.
- Email goes through `normalizeEmail`; the password through `checkNewPassword` (NFKC, 15-128 code points, blocklist, account-info context) plus the 1024-character raw cap shared with login, so the accepted password can always sign in. Hashing uses `PasswordService` with the approved scrypt parameters (`src/auth/password/hash-params.ts`), outside the transaction.
- Creation: exactly one `PLATFORM_ADMIN`, `university_id` NULL, `is_active` true, `must_change_password` true. A transaction takes `pg_advisory_xact_lock(hashtext('platform_admin_bootstrap'))`, counts **all** PLATFORM_ADMIN rows (inactive ones included) and inserts only if none exist. Concurrent attempts create at most one account; the others get `ADMIN_EXISTS`. An existing account is never reset or overwritten; no universities, users or sessions are created.
- Output shows a masked email and the new user id only. Errors print fixed messages or class and code, never values.

**Manual approval process.** (1) Owner approves creating the Development admin and supplies email and name interactively. (2) Run the dry run, review the target line. (3) Run apply, type the phrase, enter the password twice. (4) First login: `POST /auth/login`, then `POST /auth/change-password` (the only way out of the restriction; it revokes all sessions), then log in again. Production is out of scope (no Production database).


## D-018: Frontend authentication foundation (Milestone 2, S6-A)

- Status: implemented locally (S6-A); the login UI and route guards are S6-B.
- Tokens (access and refresh) live only in a module closure in `apps/web/src/features/auth/sessionManager.ts`. No localStorage, sessionStorage, IndexedDB, cookies or URL storage; `fetch` uses `credentials: 'omit'` and `cache: 'no-store'`. A page reload therefore signs the user out (accepted trade-off; no persistent session).
- Single-flight refresh per session generation; refresh is reactive (on 401 only) with at most one retry per request. Any refresh failure (including network errors) clears the session because the rotating token may have been consumed. Only a 403 with `code: PASSWORD_CHANGE_REQUIRED` changes state; other 403s are returned unchanged.
- Failed login, refresh, logout and change-password never trigger a refresh. A successful change-password discards the local session (the server revoked all sessions). `logout` always signs out locally and reports `acknowledged`/`unconfirmed`/`not-applicable` (the backend logout is idempotent and answers 204 even for unknown tokens, so `acknowledged` is not proof of revocation). `logout-all` clears the local session only after a 204.
- Dependency: `vitest@^4.1.12` (devDependency, node environment, owner-approved) is the only addition; HTTP uses the built-in `fetch`, payload checks are hand-written type guards. MUI, React Router, React Hook Form and Zod are deferred to S6-B.

## D-020: Production authentication disabled for Milestone 2 (Option A, S7-C)

- Status: approved by the owner; implemented in S7-C; Production verification pending merge.
- Production keeps NO database in Milestone 2 (OQ-003). The Production API still requires its own independent `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER` and `AUTH_JWT_AUDIENCE` (it will not start without them) and must never receive Development credentials. Authentication routes fail safely (login 503 sanitized, refresh/me 401).
- The Production web project sets `VITE_AUTH_ENABLED=false`, which makes `/login` show "Sign in unavailable" instead of the form (`authAvailability.ts`). An explicit flag was chosen over health data because `/health/db` is `disabled` in Production for diagnostics reasons and a network failure must not be confused with intentional unavailability. Default (unset) is enabled, so Preview and Development are unaffected. The flag is public and advisory; the API remains the security boundary.
- Accepted: OQ-014 (no override or Prisma upgrade), Preview Deployment Protection stays on (OQ-005), OQ-020. Deferred until public Production authentication: Production database (Option B), WAF rate limiting (OQ-022), refresh-token cleanup (OQ-023), hosted load and Supavisor/scrypt timing.


- Status: implemented locally (S6-B); hosted verification pending.
- `AuthProvider` wraps the `authSession` singleton with `useSyncExternalStore`; context exposes only the token-free session state, a login notice and action functions. Token and refresh logic stays in `sessionManager.ts`. Reload returns to anonymous.
- Route guards are UX only: `RequireAuth` (anonymous to `/login`), `RequireActiveAccount` (password change takes precedence over every role route), `RequireRole` (other roles go to `/forbidden`). Return URLs come only from router state and pass `safeReturnPath` (in-app path inside the user's own role area; never `/change-password`, external URLs or `//`).
- Forms use React Hook Form with Zod. Validation is advisory and mirrors the backend limits (email 3-254, password 1-1024 raw, new password 15-128 NFKC code points, no composition rules). Passwords are never trimmed; the email is trimmed as the backend does.
- Messages are fixed client strings mapped from status and known rule names; backend `message` text is never shown. Login 401 stays generic because the backend does not reveal lockout. Logout notices distinguish `acknowledged` (204, not proof of revocation) from `unconfirmed`; logout-all is reported as confirmed only after 204 and keeps the session on failure.
- A successful password change clears the session and returns to login; a 401 on change-password is never replayed and offers "Sign in again".
- Dependencies (owner-approved): `@mui/material`, `@mui/icons-material`, `@emotion/react`, `@emotion/styled`, `react-router`, `react-hook-form`, `zod`, `@hookform/resolvers`; dev: `@testing-library/react`, `@testing-library/dom`, `@testing-library/user-event`, `jsdom`. `@testing-library/jest-dom` omitted (peer `vitest >=5`); tests use standard `expect`. UI specs opt into jsdom per file with a docblock, leaving the Node-environment S6-A tests unchanged.
- Limitation: deep-link refresh on Vercel needs an SPA rewrite (S6-C).

## D-021: Account provisioning and academic terms (Milestone 3)

- Status: implemented locally; hosted migration pending owner approval.
- Provisioning: the administrator types a temporary initial password, checked with the approved password policy. The account is created with `must_change_password = true`. A reset sets a new temporary password, forces a change and ends all sessions. No e-mail delivery exists yet.
- Boundary: PLATFORM_ADMIN manages universities and University Admin accounts only; it has no access to lecturer, student or term data (`/admin/*` is UNIVERSITY_ADMIN only). UNIVERSITY_ADMIN scope comes from the authenticated principal, and out-of-scope records return 404.
- Deactivation raises `session_version` and revokes open session families; accounts and history are never deleted.
- Academic terms: table `academic_terms` (unique code per university, `end_date > start_date`, immutable id/university/created_at). Status values PLANNED/ACTIVE/CLOSED are provisional. Term code is immutable after creation.- Owner accepted this policy and the status values on 2026-12-19; the migration is applied to Supabase Development.

## D-022: Workflow configuration per academic term (Milestone 4)

- Tables `workflow_configurations` (one per term and version; status DRAFT/PUBLISHED/SUPERSEDED; at most one DRAFT and one PUBLISHED per term) and `workflow_configuration_components` (component key + definition version, `is_enabled`, JSON settings). Integrity is enforced in PostgreSQL (composite FK to term+university, status-transition and immutability triggers, components writable only on a DRAFT, only active definitions).
- Settings are validated on the server against the catalog JSON Schema by a hand-written validator for the schema subset the catalog uses (no Ajv dependency). Disabled components store NULL settings; components not sent are treated as absent.
- Editing a published configuration means saving a new draft (version + 1); publishing supersedes the previous published one. Closed terms cannot be configured (409). Only UNIVERSITY_ADMIN of the owning university; foreign terms return 404.
- `created_by` and `published_by` with timestamps are the audit trail until `audit_logs` (Milestone 7).
- `project_workflow_snapshots` tables are deferred to Milestone 5 (no `projects` table yet); `GET /admin/terms/:termId/workflow/snapshot-preview` shows what a new project would copy.
- Status: implemented locally; hosted migration pending owner approval.
- Owner approvals (2026-12-19): Development migration; snapshot tables deferred to Milestone 5; CLOSED terms cannot be configured; keep the hand-written validator (no Ajv); audit logs deferred to Milestone 7; project creation is blocked when the term has no published configuration; a registration pins the published version at submission and the project snapshot is copied from that pinned version (Milestone 5).
- Applied to Supabase Development only (project `bmyr...dsbp`): `prisma migrate deploy` succeeded, `migrate status` up to date (5 migrations), `migrate diff` datasource to schema empty. Production unchanged (Option A).
- UI fix found during browser smoke test: after publishing, the editor is re-keyed on the published configuration id so the new draft is prefilled from the published settings.
- Completed: PR #9 merged as `51f4550`; Production verification confirmed by the owner.

## D-023: Registration pinning and project snapshots (Milestone 5)

- Status: accepted by the owner (2026-12-19); migration `20261221120000_create_projects_and_registrations` applied to Supabase Development only.
- A registration stores `workflow_configuration_id` (the PUBLISHED version at submission; immutable by trigger). Approval creates the project, its student and supervisor rows and the snapshot from that pinned version in one transaction, after `SELECT ... FOR UPDATE` on the registration (a concurrent double approval yields 200 + 409 and one project). A pinned version that became SUPERSEDED is still valid; DRAFT is never valid.
- `project_workflow_snapshots` / `project_workflow_component_snapshots` copy the configuration version, component key, definition version, enabled flag and settings. They are append-only (UPDATE and DELETE are rejected by triggers) and one snapshot exists per project.
- Submission and project creation are blocked without a published configuration (`WORKFLOW_NOT_PUBLISHED`), in CLOSED terms (`TERM_CLOSED`), and for registrations when TOPIC_REGISTRATION is disabled (`REGISTRATION_NOT_AVAILABLE`). Review rules (`lecturerApprovalRequired`, `requireLecturerPreference`) are read from the pinned version.
- One project per student per term (DB unique). A student may hold only one open (PENDING or REVISION_REQUESTED) registration per term; after a rejection a new one may be submitted.

## D-024: Registration status machine and reviewers (Milestone 5, ACCEPTED by the owner 2026-12-19)

- PENDING -> APPROVED | REJECTED | REVISION_REQUESTED; REVISION_REQUESTED -> PENDING by student resubmission; APPROVED and REJECTED are terminal. History is the append-only `registration_request_events`. No withdraw/cancel.
- Reviewer rule (resolves OQ-016 provisionally): the preferred lecturer reviews only when the pinned `lecturerApprovalRequired` is true; a non-preferred lecturer gets 404. UNIVERSITY_ADMIN may always review in-tenant and must name the supervisor when no preferred lecturer exists. An approving lecturer becomes the supervisor. Reject and request-revision require a comment. A closed term blocks review.
- Resubmission keeps the existing preferred lecturer when none is sent.

## D-025: Direct project creation (Milestone 5, ACCEPTED by the owner 2026-12-19)

- `POST /projects` (UNIVERSITY_ADMIN) is allowed only when the term's published configuration has TOPIC_REGISTRATION disabled or absent (AGENTS.md section 6, strict reading); otherwise `DIRECT_CREATION_NOT_ALLOWED`. Source ADMIN_CREATED; the snapshot is copied from the configuration published at creation time. It needs an active student, 1 to 5 active lecturers of the same university, and no existing project or open registration for the student.
- Projects have no edit UI in this milestone. (Group creation and cancellation were added by D-026 and D-027.)

## D-026: Group registration and membership (Milestone 5 extension, owner-approved 2026-12-19)

- Supersedes "one student per project" (D-023, D-025, OQ-011). A registration or project has 1 to 5 students (the cap is a technical limit, not a university rule). The submitting student is the representative and is auto-CONFIRMED; other members must CONFIRM (`POST /registrations/:id/respond`) before approval (`MEMBERS_NOT_CONFIRMED`). Only the representative resubmits or withdraws; members are fixed at submission.
- Rule: one active registration or project per student per term, enforced by partial unique indexes on `registration_members.is_active` and `project_students.is_active` (maintained by triggers). Rejected or withdrawn registrations and cancelled projects release the students but are never deleted. `registration_members` is added; `project_students` is reused. Approval creates one project, all memberships, supervisors and one shared snapshot atomically.

## D-027: Withdrawal and cancellation (Milestone 5 extension)

- WITHDRAWN registrations: representative only, from PENDING or REVISION_REQUESTED, `SELECT ... FOR UPDATE` serializes against approval. Cancellation: University Admin of the same university only, for non-terminal projects, non-empty reason, records `cancelled_at` and `cancelled_by`; students request it externally. Cancelled projects are read-only (DB guard and `assertProjectActive`). Assumption replaced by the owner's CLOSED-term adjustment (2026-12-19): CLOSED terms still block new registrations, direct project creation, resubmission, member responses, registration approval, workflow changes and any other progression; the two administrative cleanup exceptions are (a) the representative withdrawing an existing unapproved registration and (b) the same-university University Admin cancelling an existing non-terminal project. They never reopen the term or allow new registrations; terminal states and authorization are unchanged. Accepted limits: group size 1 to 5 is the current application limit (not a universal university policy); a declined member means the representative withdraws and registers again (member replacement is deferred).

## D-028: Graduation eligibility (Milestone 5 extension)

- Graduated = has a `project_students` row on a COMPLETED project (derived, no stored flag). Enforced in `assertStudentsEligible` (submit, resubmit, approval, direct creation) and by the DB function `assert_not_graduated`. Accounts stay active; history stays readable; the Student UI shows a notice and disables New registration. The completion workflow is not implemented; tests set COMPLETED through SQL in disposable databases. Migration `20261222120000_group_registration_withdrawal_cancellation` is additive and was applied to Supabase Development on 2026-12-19 with owner approval.

## D-029: Progress report schedule (Milestone 6)

- Derived entirely from the immutable project snapshot (`frequency`, `dueDayOfWeek`, `allowLateSubmission`); no new settings. Defaults (OQ-017): UTC+07:00 calendar, period 1 starts on the snapshot creation date, 7 or 14 day periods, due at end of the due weekday within the period, one report per period, revisions only after REVISION_REQUESTED, late first submission rejected unless allowed (then flagged late), future periods rejected.

## D-030: Activity check order and roles (Milestone 6)

- Order: 404 (no tenant/membership/supervisor visibility) -> 409 COMPONENT_DISABLED (snapshot) -> mutability (CANCELLED/COMPLETED project or CLOSED term: 409, reads still allowed) -> role/membership -> business rules. Students (active members) submit and upload; supervising lecturers review; University Admin reads only; PLATFORM_ADMIN has no access. Reports, versions, reviews and documents are append-only (DB triggers, no deletes).

## D-031: Document storage (Milestone 6)

- Files are streamed through the API (raw `application/octet-stream`, filename in the query) to a storage driver; metadata, sha256 and size live in PostgreSQL, the key is `universityId/projectId/uuid`. Only the local-disk driver (`DOCUMENT_STORAGE_DIR`) and, since the M6 follow-up, a Supabase Storage driver exist. Selection: local directory, else Supabase (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`, bucket `project-documents`, private, service key only on the backend, REST calls via `fetch`, no new dependency), else fail closed (503); the hosted deployment never falls back to local disk. Effective upload limit = min(snapshot `maxFileSizeMiB`, environment limit); the environment limit defaults to 3 MiB with Supabase (Vercel body limit) and can be set with `DOCUMENT_MAX_UPLOAD_MIB`; the API returns 413 and the UI shows the effective limit. Snapshots are not modified. Future option: direct signed uploads to the private bucket for larger files. Validation: extension in snapshot `allowedFileTypes`, size within `maxFileSizeMiB`, magic bytes. Downloads are attachments, `nosniff`, `no-store`. Hosted storage requires owner approval (OQ-020).

## D-032: Completion deferred (Milestone 6)

- Project completion, evaluation and notifications stay in Milestone 7 (AGENTS.md roadmap, OQ-019). The graduation restriction (D-028) is untouched and tested via SQL-set COMPLETED projects. Migration `20261223120000_progress_reports_and_final_documents` is additive and not applied to any hosted database.

## D-033: Evaluation and completion rules (Milestone 7)

- UNIVERSITY_ADMIN records evaluations and completes projects (owner-approved for Milestone 7; the roles are the constants `EVALUATOR_ROLE` and `COMPLETION_ROLE`). An evaluation has a defense date, a free-text result and optional comments; no grading scale, weights or thresholds. Versions are append-only; the highest version is current.
- Completion requirements come only from the project's immutable workflow snapshot. PROGRESS_REPORTING enabled: at least one report and all reports APPROVED (missed periods cannot be submitted and would otherwise block completion forever). FINAL_DOCUMENT_SUBMISSION enabled: the latest version is APPROVED. PROJECT_COMPLETION enabled: its flags add recorded evaluation, all active students confirmed and all supervisors confirmed. If PROJECT_COMPLETION is disabled, those three do not apply and the admin may still complete. Both confirmations may be disabled together (OQ-019).
- Each student or supervisor confirms once; confirmation is refused when not required by the snapshot. Completion is refused (409 `COMPLETION_REQUIREMENTS_NOT_MET`) until every applicable requirement is met, and in CANCELLED/COMPLETED projects (`PROJECT_READ_ONLY`) or CLOSED terms (`TERM_CLOSED`). Completion locks the project and student rows and rechecks in one transaction. A database trigger forbids leaving COMPLETED.

## D-034: Graduation restriction reuse (Milestone 7)

- `COMPLETED` status remains the single source of graduation (D-028, `eligibility.ts`; no new flag). Graduated students keep sign-in, password changes and authorized history access. Student academic writes are refused across terms, including writes to other active projects. Approval and direct creation recheck every group member. Other projects keep their existing status and University Admin handles cleanup. COMPLETED is terminal.

## D-035: Audit log (Milestone 7)

- Minimal append-only `audit_logs` (tenant-scoped, composite FK) written in the same transaction for evaluation, confirmation, completion and project cancellation. No UI. Notifications stay deferred.

## D-036 — Role dashboards and personal notifications

- Dashboards use the totals returned by existing authorized resource lists. They use the same scope as the corresponding pages.
- The inbox records group invitations, registration decisions and withdrawals, report and document review outcomes, and project cancellation and completion. Writes share the domain transaction. Notices contain the subject and outcome. Detailed feedback remains available in the authorized activity history.
- Access uses the signed-in recipient and university. Marking a notification read is idempotent and changes only personal inbox state. The same behavior applies to graduated students.
- The existing audit log owns the administrative and academic events specified by D-035. Audit browsing, push delivery, email and exports are outside this delivery.

## D-037 Academic term and completion hardening

- Use inclusive term dates and the UTC+07:00 calendar. New terms start PLANNED. Activation is manual during the term. Administrators can still close terms and publish workflows according to the existing policy. Expiry blocks new registration and project creation while preserving existing activity and registration revision history.
- A confirmed unresolved registration or active project claims a student's eligibility across terms. Pending invitations do not claim eligibility. API writes serialize on the student rows, and the per-term unique index applies only to confirmed registration members. Graduation and historical access still follow D-034.
- This supersedes the submitted-reports-only rule in D-033. An admin can complete after the last term day only once every reporting deadline within the term has an approved report and all applicable snapshot requirements are satisfied. Existing snapshot schedules and late-submission settings are unchanged. Individual confirmation requires applicable approved work and does not depend on evaluation, other participants or the administrative time gate.
- Keep append-only free-text evaluations and the existing graduation representation for this release. See the [stabilization audit](reports/BUSINESS_RULE_HARDENING.md) for deferred structured outcomes, migration details and historical data handling.
