# M0: Platform foundation

Scope: monorepo with two applications, hosted environments, minimal health and read-only database connectivity checks.
No business tables or features. Closed 2026-12-13 (owner approval); evidence in
[PROJECT_STATUS.md](../PROJECT_STATUS.md#milestone-0).

## 1. Technology stack

| Layer | Technology (as installed) | Source |
|---|---|---|
| Runtime | Node.js 24.x (`engines` in both apps and both Vercel projects), npm, committed `package-lock.json` | [api package.json](../../apps/api/package.json), [web package.json](../../apps/web/package.json) |
| Backend | NestJS 12 (`^12.0.1`), ESM / NodeNext imports, TypeScript 6, REST under `/api/v1` | [apps/api/](../../apps/api) |
| Backend quality | Oxlint (type-aware) + Prettier, Vitest 4 (unit and e2e configs) | D-001 |
| Frontend | React 19, Vite 8, TypeScript 6, ESLint 10 (Vitest 4 added in M2) | [apps/web/](../../apps/web) |
| Database | PostgreSQL on Supabase (Development project); Prisma arrives in M1 | D-002, D-007 |
| Hosting | GitHub monorepo; two Vercel projects (`apps/web`, `apps/api`); Supabase | AGENTS.md section 3 |

Stack deviation (approved): ESLint for `apps/web`, Oxlint for `apps/api` (D-001). MUI, React Router, React Hook Form and Zod
were deliberately deferred from M0 and arrived in M2 (D-005, D-019).

## 2. Repository structure

```text
/
├── apps/
│   ├── api/    NestJS API (src/, test/, prisma/ from M1)
│   └── web/    React + Vite SPA (src/app, src/features, src/shared)
├── docs/       DECISIONS, OPEN_QUESTIONS, PROJECT_STATUS, DEPENDENCY_AUDIT, database/, report-materials/
├── AGENTS.md   Project instructions (requirements source)
└── README.md   Setup, environment variables, commands
```

Hygiene (D-006): `.env` files ignored, `.env.example` with placeholders only, no secrets in Git (agent scan of all
commits and working tree: clean **[A]**).

## 3. System architecture

```mermaid
flowchart LR
    U([Browser]) -->|HTTPS| W[React SPA<br/>Vercel project 1<br/>apps/web]
    W -->|fetch, Bearer header,<br/>CORS allow-list| A[NestJS modular monolith<br/>Vercel Node.js Function<br/>apps/api]
    A -->|Prisma + pg adapter<br/>transaction pooler, strict TLS| D[(Supabase PostgreSQL)]
```

Architecture rules in force from M0 **[C]**: modular monolith, controllers thin and services holding logic, frontend API calls
in `src/shared/api` and `src/features/*` rather than in pages, serverless-compatible API (no resident process, no local
persistent files), entry point `void bootstrap()` (no top-level `await`, which previously caused Vercel
`INTERNAL_FUNCTION_INVOCATION_FAILED`, commit `ccb1ab0`).

## 4. Deployment architecture

```mermaid
flowchart TB
    GH[(GitHub monorepo<br/>main = Production branch)]
    GH -->|push / PR| VW[Vercel web project<br/>root apps/web]
    GH -->|push / PR| VA[Vercel API project<br/>root apps/api]
    VW --> WP[Web Preview / Production]
    VA --> AP[API Preview / Production]
    WP -. VITE_API_BASE_URL .-> AP
    AP -->|Preview, Development: DATABASE_URL| SB[(Supabase Development<br/>graduation-platform-dev)]
    AP -. Production: no database<br/>health/db = disabled .-> SB
    DEV[Developer machine<br/>Prisma CLI, seed CLI] -->|DIRECT_URL session pooler 5432| SB
```

| Environment | Web | API | Database |
|---|---|---|---|
| Local | `npm run dev` (5173) | `npm run start:dev` (3000) | Supabase Development |
| Preview (per branch/PR) | branch alias | branch alias | Supabase Development |
| Production (`main`) | `https://graduation-project-management-platf-rose.vercel.app` | `https://graduation-project-management-platf-six.vercel.app` | none (Option A, OQ-003) |

Preview URLs are branch aliases recorded in PROJECT_STATUS.md. Production URLs are owner-reported baseline values.
Migrations and seeds are never run on deploy (D-007, D-009). Production had no database from M0 onward; the Production
database was never provisioned in M0-M2.

## 5. Environment configuration

| Variable | App | Class | Use |
|---|---|---|---|
| `DATABASE_URL` | api | Secret | Runtime, Supabase transaction pooler (6543); optional, API boots without it |
| `DIRECT_URL` | api | Secret | Prisma CLI/seed only, session pooler (5432); not set in hosted runtimes |
| `FRONTEND_URL` | api | Config | Comma-separated exact origins for CORS (D-004) |
| `DATABASE_SSL_CA` | api | Config (optional) | Overrides embedded Supabase Root 2021 CA (D-003) |
| `PORT` | api | Config | Local port |
| `VITE_API_BASE_URL` | web | Public | API origin of the matching environment |

Later additions: `AUTH_JWT_*`, `VITE_AUTH_ENABLED` (M2), `SWAGGER_ENABLED` (M1). Full table: [README.md](../../README.md).

Design points **[C]**: CORS allows only listed bare origins, no wildcard, no credentials
([allowed-origins.ts](../../apps/api/src/config/allowed-origins.ts), [app.setup.ts](../../apps/api/src/app.setup.ts));
database TLS is always verified for non-loopback hosts with the embedded Supabase CA and cannot be weakened by URL
parameters ([database-ssl.ts](../../apps/api/src/database/database-ssl.ts), D-003).

## 6. Platform health verification

Endpoints ([health.controller.ts](../../apps/api/src/health/health.controller.ts)):

| Endpoint | Result |
|---|---|
| `GET /` | `Hello World!` (kept for compatibility) |
| `GET /api/v1/health` | `200 ok`, independent of the database |
| `GET /api/v1/health/db` | `SELECT 1`; `200 ok` or `503` with `unavailable`, `not_configured` or `disabled` (always `disabled` when `VERCEL_ENV=production`); `Cache-Control: no-store` |

Frontend: status page ([PlatformStatusPage.tsx](../../apps/web/src/features/platform-status/PlatformStatusPage.tsx)) shows
Frontend, API and Database states separately.

Verified results:

| Check | Result | Tag |
|---|---|---|
| API lint, unit (27), e2e (5), build; web lint and build | pass | [A] |
| Health endpoints and `SELECT 1` over verified TLS (Supabase Root 2021 CA) | 200 / ok | [A] |
| Wrong CA and hostname mismatch rejected; `sslmode=disable` ignored | rejected | [A] |
| 503 bodies and logs contain no password, host or project reference | confirmed | [A] |
| CORS: `http://localhost:5173` allowed, unapproved origin gets no CORS header | confirmed | [A] |
| Preview (commit `fb39cbd`): health 200, health/db 200, `no-store`, exact-origin CORS, status page "Running / Reachable / Connected" | pass | [O] |
| Production smoke tests on merged code | pass (details not supplied to the agent) | [O] |

Known M0 limitation: Vercel Deployment Protection on Previews blocks cross-origin browser calls unless disabled; the
owner disabled it temporarily for the test and restored Standard Protection (OQ-005).

## 7. Decisions worth citing

D-001 linting split, D-002/D-003 database connectivity and TLS, D-004 API prefix and CORS, D-005 status page, D-006 hygiene.
