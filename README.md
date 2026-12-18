# Graduation Project Management Platform

A configurable, workflow-based graduation project management platform for universities.
Project instructions for AI agents live in [AGENTS.md](./AGENTS.md); current progress is in
[docs/PROJECT_STATUS.md](./docs/PROJECT_STATUS.md).

## Repository layout

| Path | Description |
|---|---|
| `apps/web` | React + TypeScript + Vite frontend |
| `apps/api` | NestJS 12 REST API (ESM, Vitest, Oxlint) |
| `docs/` | Decisions, open questions, and project status |

## Prerequisites

- Node.js 24.x and npm (both apps declare `"engines": {"node": "24.x"}`)
- A Supabase Development project (PostgreSQL). Docker is **not** required.

## Environment variables

Copy each `.env.example` to `.env` (real `.env` files are git-ignored) and fill in the values.
Never commit secrets and never put secrets in `VITE_` variables.

| Variable | App | Type | Purpose |
|---|---|---|---|
| `DATABASE_URL` | api | Secret | Runtime PostgreSQL connection (Supabase transaction pooler, port 6543) |
| `DIRECT_URL` | api | Secret | Migration connection (not used in Milestone 0) |
| `FRONTEND_URL` | api | Config | Comma-separated list of allowed browser origins (bare origins only: no wildcards, credentials, path, query, or fragment) |
| `DATABASE_SSL_CA` | api | Config (optional) | PEM CA that overrides the embedded Supabase Root 2021 CA for database TLS verification |
| `PORT` | api | Config | Local listening port (default 3000) |
| `VITE_API_BASE_URL` | web | Public config | API base URL for the matching environment |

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
# Database integration tests: starts a disposable embedded PostgreSQL (no Docker, no Supabase); see D-012
cd apps/api && npm run test:db
cd apps/web && npm run lint && npm run build
```

## Database migrations

No migrations exist yet. Prisma and the schema are introduced in Milestone 1.

## Deployment (Vercel)

Two Vercel projects use the same repository: `apps/web` (frontend) and `apps/api` (API).
Preview deployments are created for feature branches; `main` is Production.

- **Preview API** needs `DATABASE_URL` (Supabase Development) and `FRONTEND_URL` (the matching frontend Preview origin).
- **Preview web** needs `VITE_API_BASE_URL` pointing to the matching API Preview, not Production.
- **Production** must not use Supabase Development credentials.
- `apps/api/src/main.ts` must keep `void bootstrap()` (no top-level `await`).
- Migrations are never run automatically on deployment.
