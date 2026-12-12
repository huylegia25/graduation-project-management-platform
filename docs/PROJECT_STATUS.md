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
- Agent-side limitation: unauthenticated requests to both Preview URLs return HTTP 302 (Vercel Deployment
  Protection), so the agent could not run hosted tests; the owner verified manually (below).

### Hosted Preview verification (performed manually by the project owner, not by the agent)

Tested against the deployments for commit `1816dfb` (the code under test; later commits are docs only):

- API Preview `GET /` returned "Hello World!"; `GET /api/v1/health` returned 200 `ok`; `GET /api/v1/health/db`
  returned 200 `ok` (so Preview connects to Supabase Development with verified TLS).
- Web Preview status page rendered: Frontend "Running", API "Reachable", Database "Connected". Requests used the
  API Preview URL, not the Production API. Results held with browser cache disabled.
- CORS: `https://example.com` got HTTP 200 with no `Access-Control-Allow-Origin` and `Vary: Origin`; the web
  Preview origin got `Access-Control-Allow-Origin` equal to that exact origin and `Vary: Origin`. No wildcard.
- Environment variables were set by the owner and not inspected by the agent.

### Known Preview limitation (Vercel Deployment Protection)

- An initial cross-origin HTTP 401 was caused by Vercel Deployment Protection (Vercel SSO nonce cookie). The
  integration passed after the owner temporarily disabled Authentication on the API Preview project; it has since
  been restored to Standard Protection.
- Cross-origin browser calls between the two protected Previews may fail again. Not bypassed, and neither CORS
  nor application code was changed (see OQ-005).
- The agent could not run automated hosted tests (HTTP 302 on unauthenticated requests).

### Observations

- Health endpoints now send `Cache-Control: no-store` (200 and 503) via `NoStoreInterceptor` (OQ-006 resolved).
  Verified locally by e2e tests (lint, unit, e2e, build all exit 0). The hosted Preview must be re-verified
  manually for this header on the new deployment (earlier hosted results were for commit `1816dfb`).

### Pending

- Re-verify the Preview after the final documentation push only if the owner wants it (docs-only; no code change).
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
