# Project Status

Last updated: 2026-12-13 (Milestone 0, branch `feat/milestone-0-health-check`)

## Milestone 0

### Verified (actually executed)

- Local: API lint, unit tests (9), e2e tests (5), and build pass; web lint and build pass.
- Local: `GET /`, `GET /api/v1/health`, and `GET /api/v1/health/db` return 200; `SELECT 1` succeeds against
  Supabase Development.
- Local: `/health/db` returns 503 when `DATABASE_URL` is unset or invalid, and when `VERCEL_ENV=production`;
  `/health` stays 200 in each case.
- Local: CORS allows `http://localhost:5173` and sends no CORS headers to an unapproved origin.
- Local: the status page was checked in a browser for loading, success, and API-unreachable states.

### Pending

- Preview deployment verification (frontend and API Preview URLs, Preview-to-Preview communication, CORS).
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
