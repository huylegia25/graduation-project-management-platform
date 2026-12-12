# Architecture and Project Decisions

## D-001: Linting tooling (approved)

- `apps/api` keeps Oxlint (type-aware, NestJS 12 scaffold default) with Prettier.
- `apps/web` keeps ESLint (Vite scaffold default).
- AGENTS.md section 3 was updated accordingly.

## D-002: Milestone 0 database connectivity check

- Minimal `pg` pool (`max: 1`, lazily created, 5 s connect/query/statement timeouts) running `SELECT 1`.
  Prisma and the formal schema are deferred to Milestone 1.
- Uses `DATABASE_URL` only (Supabase transaction pooler). `DIRECT_URL` is not used at runtime.
- `GET /api/v1/health/db` returns only a status; failures return 503 with
  `unavailable`, `not_configured`, or `disabled`. Driver errors are logged by code only.
- The check is disabled when `VERCEL_ENV=production` until a Production database and an
  access policy are approved.

## D-003: Database TLS

- Verified locally that the Supabase pooler accepts a non-TLS connection, so TLS is enforced in code
  for every non-localhost host.
- The pooler certificate chain is not publicly trusted (`SELF_SIGNED_CERT_IN_CHAIN`), so the code uses
  `rejectUnauthorized: false` for now. This encrypts traffic but does not authenticate the server.
  Certificate pinning/verification is tracked in OPEN_QUESTIONS.md.

## D-004: API prefix and CORS

- Global prefix `api/v1`; `GET /` is excluded and remains available at the root.
- `FRONTEND_URL` is a comma-separated allow-list. Entries are trimmed, normalized to origins, and
  invalid, wildcard, or non-http(s) entries are ignored (count logged, values never logged).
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
