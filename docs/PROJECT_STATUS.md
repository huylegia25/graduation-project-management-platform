# Project Status

Last updated: 2026-12-13 (Milestone 0, branch `feat/milestone-0-health-check`)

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

- Branch pushed; local `HEAD` equals `origin/feat/milestone-0-health-check` (`1816dfb`). Draft PR #1 opened.
- Both Vercel deployments for the PR report success (web project and API project `-zpq3`).
- Web Preview alias: `https://graduation-project-management-platform-git-f703b4-hcmute-itk-22.vercel.app`
- API Preview alias: `https://graduation-project-management-platform-git-fe0734-hcmute-itk-22.vercel.app`
- Blocker: unauthenticated requests to both Preview URLs return HTTP 302 (Vercel Deployment Protection), so
  hosted smoke tests cannot be automated. Manual browser verification is required; protection is not weakened.

### Pending

- Hosted Preview smoke tests (manual, browser-based), including Preview-to-Preview communication and CORS.
- Vercel environment variable confirmation by the project owner (see README, Deployment).
- Merge into `main` requires explicit approval.

### Assumptions / not verified

- Vercel environment variables were configured by the owner and have not been inspected by the agent.
- Production has no database yet; `/health/db` is disabled there by design.

## Baseline URLs (owner-reported)

- Frontend Production: https://graduation-project-management-platf-rose.vercel.app
- API Production: https://graduation-project-management-platf-six.vercel.app

## Database and migrations

- Supabase Development project: `graduation-platform-dev` (connectivity verified with `SELECT 1` only).
- No Prisma schema, migrations, or seed data exist. None were run.

## Blockers and open items

See [OPEN_QUESTIONS.md](./OPEN_QUESTIONS.md).
