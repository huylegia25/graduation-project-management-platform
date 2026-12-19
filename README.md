# Graduation Project Management Platform

A configurable, workflow-based graduation project management platform for universities.
Project instructions for AI agents live in [AGENTS.md](./AGENTS.md); current progress is in
[docs/PROJECT_STATUS.md](./docs/PROJECT_STATUS.md).

For an end-to-end walkthrough, API references and the hosted Preview runbook, see the
[demonstration guide](./docs/reports/DEMO_GUIDE.md). The [Final Report material index](./docs/report-materials/FINAL_REPORT_INDEX.md)
links the existing diagrams, verification records and screenshot checklists.

## Repository layout

| Path | Description |
|---|---|
| `apps/web` | React + TypeScript + Vite frontend |
| `apps/api` | NestJS 12 REST API (ESM, Vitest, Oxlint) |
| `docs/` | Decisions, open questions, project status, dependency audit, [database ERD](./docs/database/ERD.md) |

## Prerequisites

- Node.js 24.x and npm (both apps declare `"engines": {"node": "24.x"}`)
- Use Supabase Development for hosted integration or the disposable PostgreSQL launcher for an isolated local demo. Docker is optional.

## Environment variables

Copy each `.env.example` to `.env` (real `.env` files are git-ignored) and fill in the values.
Never commit secrets and never put secrets in `VITE_` variables.

| Variable | App | Type | Purpose |
|---|---|---|---|
| `DATABASE_URL` | api | Secret | Runtime PostgreSQL connection (Supabase transaction pooler, port 6543). Optional: without it the API still starts and `/api/v1/health/db` reports `not_configured`. |
| `DIRECT_URL` | api | Secret | Migration and seed connection (Supabase session pooler or direct, port 5432). Used only by Prisma CLI and the seed CLI; not needed by the hosted runtime. |
| `FRONTEND_URL` | api | Config | Comma-separated list of allowed browser origins (bare origins only: no wildcards, credentials, path, query, or fragment) |
| `DATABASE_SSL_CA` | api | Config (optional) | PEM CA that overrides the embedded Supabase Root 2021 CA for database TLS verification |
| `DOCUMENT_STORAGE_DIR` | api | Config (optional) | Local directory for private final documents (development only); takes precedence over Supabase Storage |
| `SUPABASE_URL` | api | Config (optional) | Supabase project URL for private document storage (backend only) |
| `SUPABASE_SERVICE_ROLE_KEY` | api | Secret (optional) | Server-side key for the private `project-documents` bucket; never expose to the browser |
| `DOCUMENT_STORAGE_BUCKET` | api | Config (optional) | Bucket name, default `project-documents` |
| `DOCUMENT_MAX_UPLOAD_MIB` | api | Config (optional) | Environment upload limit; default 3 with Supabase Storage; effective limit is the smaller of this and the snapshot limit |

| `PORT` | api | Config | Local listening port (default 3000) |
| `SWAGGER_ENABLED` | api | Config (optional) | `true` enables Swagger locally regardless of `NODE_ENV`; ignored on Vercel |
| `SEED_EXPECTED_PROJECT_REF` | api | Config (per command) | 20-character Supabase Development project reference required by the seed CLI; pass it in the command environment, do not store it in `.env` |
| `VITE_API_BASE_URL` | web | Public config | API base URL for the matching environment |
| `VITE_AUTH_ENABLED` | web | Public config (optional) | Build-time flag. Only the value `false` replaces the sign-in form with an "unavailable" notice. Unset or any other value keeps sign-in enabled. Set `false` on the **Production** web project only while the Production API has no database (D-020); leave unset in Preview and Development. Not a security control. |
| `AUTH_JWT_SECRET` / `AUTH_JWT_ISSUER` / `AUTH_JWT_AUDIENCE` | api | Secret / Config / Config | Required in every environment, including Production without a database (the API will not start without them). Production values must be independent of Development. |

### Private document storage (Development bucket setup, owner action)

1. In the Supabase **Development** project (not Production): Storage, New bucket, name `project-documents`, leave **Public bucket OFF**. Optionally set a file size limit of 3 MB and allowed MIME types `application/pdf`, `application/msword`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document` (the API already validates type and size).
2. Do not add any storage policies: the API accesses the bucket only with the service role key, so anonymous and authenticated clients have no access.
3. In Project Settings, API, copy the project URL and the `service_role` key. In the Vercel **API** project, add `SUPABASE_URL` (Config) and `SUPABASE_SERVICE_ROLE_KEY` (Secret) for the **Preview/Development** environment only; optionally `DOCUMENT_STORAGE_BUCKET`. Do not set them for Production and do not prefix them with `VITE_`.
4. Redeploy the API Preview. Hosted uploads are limited to 3 MiB per file (temporary, below the Vercel request body limit of about 4.5 MB); the UI shows the effective limit. Larger files need direct uploads to private storage with signed URLs (future work, not implemented). Without the variables, uploads fail closed with 503 `STORAGE_NOT_CONFIGURED`.

Development and Preview use Supabase Development; Production has **no** database configured in Milestone 1
(OQ-003) and must never receive Development credentials.

## Local development

```bash
# API (http://localhost:3000)
cd apps/api
npm install
npm run start:dev      # loads apps/api/.env

# Web (http://localhost:5173)
cd apps/web
npm install
npm run dev
```

## Health endpoints

| Endpoint | Description |
|---|---|
| `GET /` | Original sample route (kept for backward compatibility) |
| `GET /api/v1/health` | API liveness; independent of the database |
| `GET /api/v1/health/db` | Runs `SELECT 1`. Returns `200 {"status":"ok"}` or `503 {"status":"unavailable" \| "not_configured" \| "disabled"}`. Always `disabled` when `VERCEL_ENV=production`. |

## Quality checks

```bash
cd apps/api && npm run lint && npm test && npm run test:e2e && npm run build
cd apps/api && npm run prisma:validate
# Database integration tests: starts a disposable embedded PostgreSQL (no Docker, no Supabase); see D-012
cd apps/api && npm run test:db
cd apps/web && npm run lint && npm run build
```

- `npm test` (unit, `*.spec.ts`), `npm run test:e2e` (`*.e2e-spec.ts`) and `npm run test:db` (`test/db/*.db-spec.ts`)
  are independent suites. `test:db` is never part of the build or the Vercel deployment.
- `test:db` uses the pinned devDependency `embedded-postgres@17.12.0-beta.19` (PostgreSQL 17.12). It needs no
  Docker and never connects to Supabase: it starts its own server on a random loopback port in a temp directory
  and removes it afterwards. Verified on Windows with Node.js 24; Linux and macOS are not verified. It does not
  replace the Supabase TLS and pooler checks, which remain hosted/manual (D-012).

## Authentication (Milestone 2, in progress)

The authentication module (`apps/api/src/auth`: login, refresh, logout, logout-all, me, change-password under
`/api/v1/auth`, persistent refresh-token store, password policy) is **active in `AppModule`** (S4, local). The
`AuthenticationGuard` and a deny-by-default `AuthorizationGuard` are global: a route without an explicit policy
(`@PublicRoute()`, `@Authenticated()` or `@Roles(...)`) is denied. Design, route matrix and tenant rules: D-013 to
D-016 in [docs/DECISIONS.md](./docs/DECISIONS.md). The API **requires**
`AUTH_JWT_SECRET` (Secret), `AUTH_JWT_ISSUER` and `AUTH_JWT_AUDIENCE` (Config) in every environment, including
Production, and refuses to start without them. Never commit real values.

## API documentation (Swagger)

Swagger UI is at `/api/v1/docs` and the OpenAPI JSON at `/api/v1/docs-json`. They are available only in
Development and Preview: locally when `NODE_ENV` is `development` or `test` or `SWAGGER_ENABLED=true`; on
Vercel only when `VERCEL_ENV` is `preview` or `development`. They are disabled when `VERCEL_ENV=production` and in
any unknown environment (D-010, D-011).

## Database migrations and seed

Prisma 7 is pinned (`prisma.config.ts` reads `DIRECT_URL`, with strict TLS for non-loopback hosts). The
schema history is in `apps/api/prisma/migrations`. Migrations and seeds are **never run
automatically** (not by the build, a deployment, or the application) and require explicit owner approval.

```bash
cd apps/api
npm run prisma:validate
npm run prisma:migrate:status                 # read-only
npm exec --no -- prisma migrate deploy        # applies pending migrations; Supabase Development only, after approval
npm run build                                 # the seed CLI runs from dist
SEED_EXPECTED_PROJECT_REF=<dev-project-ref> npm run db:seed:dry-run
SEED_EXPECTED_PROJECT_REF=<dev-project-ref> npm run db:seed:apply   # one-time, after approval
```

The seed CLI refuses to run when `NODE_ENV=production`, on Vercel, when `SEED_EXPECTED_PROJECT_REF` is missing,
or when `DIRECT_URL` and `DATABASE_URL` do not both target that project, and it has no loopback exception. It is
idempotent, never updates or deletes rows, and aborts on any conflict. Details: D-007 to D-009, D-012 and
[docs/database/ERD.md](./docs/database/ERD.md).

### First Platform Admin bootstrap (manual CLI)

```bash
npm run build
SEED_EXPECTED_PROJECT_REF=<dev-project-ref> npm run db:bootstrap-admin:dry-run   # default: prompts, validates, writes nothing
SEED_EXPECTED_PROJECT_REF=<dev-project-ref> npm run db:bootstrap-admin:apply     # only after explicit approval
```

Same target guard as the seed (Supabase Development only; refuses Production and Vercel). Email, name and password are entered interactively (the password is not echoed and is never taken from arguments or environment). It creates one `PLATFORM_ADMIN` with `must_change_password = true` and refuses if any Platform Admin already exists. After the first login the password must be changed via `POST /api/v1/auth/change-password`. See D-017.

## Deployment (Vercel)

Two Vercel projects use the same repository: `apps/web` (frontend) and `apps/api` (API).
Preview deployments are created for feature branches; `main` is Production.

- **Preview API** needs `DATABASE_URL` (Supabase Development) and `FRONTEND_URL` (the matching frontend Preview origin).
- **Preview web** needs `VITE_API_BASE_URL` pointing to the matching API Preview, not Production.
- Preview aliases are branch-specific (OQ-004): for each new branch update `FRONTEND_URL` (API, Preview) and
  `VITE_API_BASE_URL` (Web, Preview) and redeploy, because both are read at build or start time.
- Preview URLs sit behind Vercel Deployment Protection, so scripted requests without a bypass receive a Vercel
  authentication page (OQ-005); verify Previews in a signed-in browser.
- **Production** uses Option A with `DATABASE_URL` unset and Web `VITE_AUTH_ENABLED=false`. The owner confirmed
  both M8 deployments succeeded. Functional hosted verification is pending. The [Production handover runbook](docs/reports/PRODUCTION_HANDOVER.md)
  covers isolated Supabase setup, operator-only migrations and bootstrap, Vercel activation, smoke tests and rollback.
- `apps/api/src/main.ts` must keep `void bootstrap()` (no top-level `await`).
- Migrations are never run automatically on deployment.
