# Figures, captions and screenshot checklist

## 1. Diagrams ready to paste (Mermaid, already written)

| Fig. | Suggested caption | Location |
|---|---|---|
| 1 | Repository structure of the monorepo | [M0 section 2](./M0_PLATFORM_FOUNDATION.md#2-repository-structure) (text tree) |
| 2 | System architecture of the platform (browser, React SPA, NestJS API, Supabase PostgreSQL) | [M0 section 3](./M0_PLATFORM_FOUNDATION.md#3-system-architecture) |
| 3 | Deployment architecture on GitHub, Vercel and Supabase; Production without a database | [M0 section 4](./M0_PLATFORM_FOUNDATION.md#4-deployment-architecture) |
| 4 | Entity-relationship diagram of the workflow component catalog (Milestone 1) | [M1 section 1](./M1_BACKEND_FOUNDATION_DATABASE.md#1-database-design-and-erd-state-at-m1) |
| 5 | Prisma runtime and migration connection architecture | [M1 section 2](./M1_BACKEND_FOUNDATION_DATABASE.md#2-prisma-architecture-and-migration-approach) |
| 6 | Entity-relationship diagram of the authentication schema | [M2 section 3](./M2_AUTHENTICATION_TENANT_AUTHORIZATION.md#3-authentication-erd) |
| 7 | Sequence diagram: login with lockout and race-safe session creation | M2 section 4.1 |
| 8 | Sequence diagram: refresh token rotation and reuse handling | M2 section 4.2 |
| 9 | Sequence diagram: mandatory password change | M2 section 4.3 |
| 10 | Sequence diagram: logout and logout from all devices | M2 section 4.4 |
| 11 | Activity diagram: authentication and authorization of a request | [M2 section 5](./M2_AUTHENTICATION_TENANT_AUTHORIZATION.md#5-authentication-activity-diagram-every-request) |
| 12 | Frontend authentication architecture | [M2 section 6](./M2_AUTHENTICATION_TENANT_AUTHORIZATION.md#6-frontend-authentication-architecture) |

Render with any Mermaid renderer (VS Code preview, mermaid.live, `mmdc`) and export as SVG or PNG. Combine ERDs of M1, M2 and
the M3 `academic_terms` table into one schema figure if the report needs a single database diagram.

## 2. Tables suitable for the report

Technology stack (M0 s1), environment matrix (M0 s4), catalog definitions (M1 s3), database security controls (M1 s4), route
policy and role matrices (M2 s2), endpoint summary (M2 s7), test results (M0 s6, M1 s6, M2 s8), limitations (M2 s9).

## 3. Screenshot checklist

No historical screenshot is stored in the repository, and none was produced here. Items below must be captured by the
owner from the current system, dated, and labelled with the environment they come from. Never show secrets: hide connection
strings, JWT values, tokens, passwords, `credentials.json`, project references and personal e-mail addresses.

| # | Screenshot | Milestone | Environment | Suggested caption | Done |
|---|---|---|---|---|---|
| S1 | GitHub repository root and `apps/` tree | M0 | GitHub | Monorepo structure on GitHub | [ ] |
| S2 | Vercel web project: Settings > General showing Root Directory `apps/web`, Node.js 24.x | M0 | Vercel | Frontend project configuration | [ ] |
| S3 | Vercel API project: Root Directory `apps/api`, Node.js 24.x | M0 | Vercel | Backend project configuration | [ ] |
| S4 | Vercel environment variable list (names and scopes only, values hidden) for both projects | M0 | Vercel | Environment variables by scope | [ ] |
| S5 | Supabase Development project overview and Data API disabled setting (no keys visible) | M0/M1 | Supabase | Managed PostgreSQL project; Data API disabled | [ ] |
| S6 | Web status page: Frontend Running, API Reachable, Database Connected | M0 | Preview | Platform status page | [ ] |
| S7 | Browser or curl output of `GET /api/v1/health` and `/health/db` with `Cache-Control: no-store` | M0 | Preview | Health endpoints | [ ] |
| S8 | Same status page on Production showing database check disabled | M1/M2 | Production | Production without a database | [ ] |
| S9 | GitHub pull requests #1, #3, #5 with Vercel Preview checks green | M0-M2 | GitHub | Preview deployments per pull request | [ ] |
| S10 | Swagger UI `/api/v1/docs` listing health and auth endpoints with schemas | M1/M2 | Preview | OpenAPI documentation | [ ] |
| S11 | Production `/api/v1/docs` returning 404 | M1 | Production | Swagger disabled in Production | [ ] |
| S12 | Supabase table list (or Prisma Studio) showing the five tables, RLS enabled, and the four catalog rows | M1/M2 | Development | Database tables and seeded catalog | [ ] |
| S13 | Terminal: `prisma migrate status` reporting up to date (needs a read-only run, owner decision) | M1 | Development | Migration status | [ ] |
| S14 | Terminal: unit, e2e and `test:db` summaries (requires a fresh run; historical counts are in the M2 file) | M1/M2 | Local | Automated test results | [ ] |
| S15 | Login page, empty-form validation and generic invalid-credentials message | M2 | Local or Preview | Sign-in form and validation | [ ] |
| S16 | Mandatory change-password page with only Sign out available | M2 | Local or Preview | Forced password change | [ ] |
| S17 | Role landing pages for the four roles (one per role) | M2 | Local | Role-specific landing pages | [ ] |
| S18 | `/forbidden` after opening another role's route | M2 | Local | Frontend role guard | [ ] |
| S19 | Authenticated shell at 375 px (drawer open) and at 1280 px | M2 | Local | Responsive application shell | [ ] |
| S20 | Browser DevTools Application tab: empty localStorage, sessionStorage and cookies after sign-in | M2 | Local | No persistent token storage | [ ] |
| S21 | Production login page showing "Sign in unavailable" | M2 | Production | Authentication disabled in Production | [ ] |
| S22 | Swagger or curl showing 401 without token and 403 `PASSWORD_CHANGE_REQUIRED` | M2 | Preview or Local | Deny-by-default responses | [ ] |

Notes: for S15-S20 use the disposable environment (`npm run local:integration`, loopback only, synthetic users). The owner
previously viewed screenshots of S15-S19 locally (PROJECT_STATUS.md); they must be retaken if they are to appear in the report.
Do not present agent-side browser measurements as images, since no image was retrieved.
