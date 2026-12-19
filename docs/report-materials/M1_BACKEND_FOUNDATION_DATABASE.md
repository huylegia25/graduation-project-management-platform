# M1: Backend foundation and database

Scope: Prisma 7 data layer, first table (workflow component catalog), immutable seed, validation, error handling, Swagger,
database integration tests. No authentication and no business endpoints. Merged as `a0e51f8`; evidence in
[PROJECT_STATUS.md](../PROJECT_STATUS.md#milestone-1-completed). Decisions D-007 to D-012.

## 1. Database design and ERD (state at M1)

Exactly one business table was introduced; it is a global (non-tenant) platform catalog.

```mermaid
erDiagram
    workflow_component_definitions {
        uuid id PK "gen_random_uuid()"
        varchar_64 key "UK(key, version), ^[A-Z][A-Z0-9_]*$"
        int version "UK(key, version), >= 1"
        varchar_128 display_name
        text description "NULL"
        jsonb settings_schema "JSON object"
        boolean is_active "default false; one active per key"
        timestamptz_3 created_at
        timestamptz_3 updated_at "Prisma @updatedAt"
    }
```

Constraints that Prisma cannot express live in migration SQL: CHECKs (version, key format, schema is an object), partial
unique index (one active version per key), immutability trigger, RLS and privileges. Full column table:
[ERD.md](../database/ERD.md). Schema source: [schema.prisma](../../apps/api/prisma/schema.prisma).

## 2. Prisma architecture and migration approach

```mermaid
flowchart LR
    subgraph Runtime[Hosted runtime]
        S[Services] --> DS[DatabaseService<br/>lazy PrismaClient + PrismaPg]
        DS -->|DATABASE_URL<br/>transaction pooler 6543| DB[(Supabase PostgreSQL)]
    end
    subgraph Tooling[Developer machine only]
        CLI[Prisma CLI via npm scripts<br/>prisma.config.ts] -->|DIRECT_URL<br/>session pooler 5432<br/>strict TLS temp CA file| DB
        SEED[Seed CLI<br/>dist/database/seed/run.js] -->|DIRECT_URL, guarded| DB
    end
```

| Topic | Decision |
|---|---|
| Version | Prisma `7.10.1`, exact pins for `prisma`, `@prisma/client`, `@prisma/adapter-pg`; always via npm scripts, never `npx prisma` (D-007) |
| Client | One lazily created `PrismaClient` per instance ([database.service.ts](../../apps/api/src/database/database.service.ts)); app boots without `DATABASE_URL`; generated client git-ignored (`prisma generate` in `build`, `lint`, tests) |
| Connections | Runtime uses pooled `DATABASE_URL`; CLI uses `DIRECT_URL` through [prisma.config.ts](../../apps/api/prisma.config.ts) |
| Migration TLS | [migration-connection.ts](../../apps/api/prisma/migration-connection.ts) writes the CA to a private temp file and forces `sslmode=require&sslaccept=strict`; all other SSL parameters are stripped |
| Execution | Manual `prisma migrate deploy`, Development first; never on build, deploy or startup. `migrate dev` was never run against Supabase |
| Immutability | Applied migrations are never edited (checksums); `.gitattributes` pins LF in the migrations folder (D-008) |

Migrations created in M1 (M2 added a third, see M2 file):

| Migration | Purpose |
|---|---|
| `20261214163500_create_workflow_component_definitions` | Catalog table, constraints, trigger, RLS, revoke `anon`/`authenticated` |
| `20261215164500_secure_prisma_migrations_table` | RLS and full revoke on `_prisma_migrations` (conditional via `to_regclass`, needed for shadow databases) |

Applied to Supabase Development once each, with `prisma migrate status` up to date and `migrate diff` exit 0 **[A]**
(PostgreSQL 17.12, TLS 1.3, checksums equal file hashes). Never applied to Production.

Lessons usable in the report: Prisma history bookkeeping sits outside the SQL transaction (isolated failure test left an
unfinished row, **[A]**); the unconditional hardening SQL broke the shadow database (P3006) and was made conditional.

## 3. Workflow component catalog design

Definitions are platform-owned data created by the development team (AGENTS.md section 5); universities can only select
them (Milestone 4). `is_active` only means "selectable"; it enables nothing for any university.

| Key | Settings (JSON Schema 2020-12, `additionalProperties: false`) |
|---|---|
| `TOPIC_REGISTRATION` | `lecturerApprovalRequired` (default true), `requireLecturerPreference` (default true) |
| `PROGRESS_REPORTING` | `frequency` WEEKLY or BIWEEKLY (default WEEKLY), `dueDayOfWeek` 1-7, `allowLateSubmission` (default false) |
| `FINAL_DOCUMENT_SUBMISSION` | `allowedFileTypes` from PDF, DOC, DOCX (default PDF, DOCX), `maxFileSizeMiB` 1-50 (default 20, provisional) |
| `PROJECT_COMPLETION` | student confirmation, supervisor confirmation (default true), `requireEvaluationRecorded` (default false) |

Versioning: unique `(key, version)`, one active version per key, `settings_schema` immutable after insert (trigger), so a
change ships as a new version and old snapshots stay reproducible. Seed ([seed/](../../apps/api/src/database/seed)): manual,
idempotent, one advisory-locked transaction, create-missing / leave-identical / abort-on-difference, never update or delete
(D-009). Applied to Development: 4 rows, then dry-run and re-apply wrote nothing **[A]**. Settings validation library is
deferred to M4.

## 4. Database connectivity and security design

| Control | Implementation | Evidence |
|---|---|---|
| Verified TLS | `rejectUnauthorized: true` with embedded Supabase Root 2021 CA; loopback only is plain; CA override via `DATABASE_SSL_CA`; URL SSL parameters stripped (D-003) | wrong CA / hostname mismatch rejected **[A]** |
| Pooler split | Runtime 6543 (serverless-friendly), migration 5432 | Both verified on Development **[A]** |
| Production gate | `VERCEL_ENV=production` forces `/health/db` to `disabled`; no Development credentials in Production | **[O]** |
| RLS | Enabled (not forced) with no policies on both tables; `anon`/`authenticated` revoked; `_prisma_migrations` revoked for `service_role` too | ACL checked on Development **[A]** |
| Data API | Disabled on the Development project | **[O]** (OQ-015 resolved) |
| Table owner | Backend connects as owner (`postgres`, BYPASSRLS): tenant isolation therefore must come from service code, not RLS | D-014 **[C]** |
| Seed/bootstrap guard | `assertSeedTarget`: expected project reference must match both URLs, Supabase pooler only, refuses production/Vercel, no loopback exception ([seed-guard.ts](../../apps/api/src/database/seed/seed-guard.ts)) | unit tests **[A]** |
| Secrets | Never logged; error bodies carry codes only | tests **[A]** |

Accepted residual: `service_role` keeps default privileges on the catalog table (D-008, harmless while the Data API is off).

## 5. API foundation

Wiring in [app.setup.ts](../../apps/api/src/app.setup.ts) (`configureApp`, shared by `main.ts` and e2e tests):

| Concern | Behaviour |
|---|---|
| Prefix | `/api/v1`, root `GET /` excluded |
| Validation | Global `ValidationPipe`: whitelist, forbid non-whitelisted, no implicit conversion ([validation.ts](../../apps/api/src/common/validation.ts)) |
| Errors | `{statusCode, error, message, path, timestamp}`; static messages, no query string, no stack; validation adds `details: [{field, rules}]` without submitted values; 500 generic ([all-exceptions.filter.ts](../../apps/api/src/common/all-exceptions.filter.ts)) |
| Health contract | Controller-scoped filter keeps exact 503 bodies and `no-store` |
| Swagger | `/api/v1/docs`, `/api/v1/docs-json`; bundled assets (no CDN); on only for Vercel `preview`/`development` or local development; fails closed in Production ([swagger.ts](../../apps/api/src/config/swagger.ts), D-010, D-011) |
| CORS | Exact origin allow-list, no credentials |

Endpoints at M1: `GET /`, `GET /api/v1/health`, `GET /api/v1/health/db`, Swagger routes.

Defect story for the report (D-011): Swagger UI assets returned 404 on Vercel Preview because file tracing did not package
the runtime-resolved `swagger-ui-dist` directory (inferred root cause); a `vercel.json` `includeFiles` attempt was rejected by
Vercel; fixed by literal `require.resolve` references, verified by the owner **[O]**.

## 6. Recorded testing results

| Suite | Result | Tag |
|---|---|---|
| Unit tests (`npm test`) | 95 pass (27 at M0, 43 at S3, 72 at S4) | [A] |
| e2e (`npm run test:e2e`) | 23 pass | [A] |
| Database integration (`npm run test:db`) | 27 pass, three consecutive runs, no leftover temp directories | [A] |
| API lint, `build`, `prisma validate`; web lint and build | exit 0 | [A] |
| `npm audit` | 10 findings, identical to documented baseline (OQ-014); 3 high under `--omit=dev` through `prisma -> @prisma/config -> effect` | [A] |
| Preview regression S1-S7 (health, Swagger, 404 shape, CORS, status page) | pass | [O] |
| Production smoke on `a0e51f8`: health 200, `health/db` 503 `disabled`, Swagger 404, CORS exact origin | pass | [O] |

Database test design (D-012): disposable embedded PostgreSQL 17.12 (pinned `embedded-postgres` beta), loopback only,
harness-created roles imitating Supabase, `assertHarnessUrl()` on every connection, connection variables removed from the
environment. Covers migration replay, constraints, trigger, RLS/ACL under `SET ROLE`, real `prisma migrate deploy`, seed
idempotency, rollback and concurrent runs. It does not replace hosted TLS/pooler checks.

Limitations: CRUD and interactive transactions through the transaction pooler were unverified at M1 (covered later by M2
hosted authentication checks); embedded tests verified on Windows with Node 24 only; OQ-014 vulnerability remains accepted;
the deployed Vercel bundle contents were not inspected.
