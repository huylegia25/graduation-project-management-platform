# Open Questions

Unresolved decisions. Do not implement irreversible choices for these without approval.

## Milestone 0 (infrastructure)

- **OQ-001 Database diagnostics access policy.** `GET /api/v1/health/db` is public in non-production
  environments and disabled in Production. Decide, before enabling it in Production, whether it
  requires authentication (for example PLATFORM_ADMIN only), an internal token, or removal.
  Revisit in Milestone 2.
- ~~**OQ-002 Database TLS verification.**~~ Resolved: certificate and hostname verification are enforced
  with the Supabase Root 2021 CA (see DECISIONS D-003). Remaining follow-up: plan the CA rotation before
  2031-04-26 and confirm the Production project uses the same CA chain.
- **OQ-003 Production database.** Production Supabase credentials are not provisioned. Define when and how
  Production receives its own database and when `/health/db` may be enabled there.
- **OQ-004 Preview CORS origins.** Preview frontend origins change per deployment. Decide whether to rely on a
  stable branch alias only, or maintain an explicit allow-list per Preview.
  Observed in Milestone 1 (S2): the Preview values of `FRONTEND_URL` and `VITE_API_BASE_URL` still pointed at the
  Milestone 0 branch aliases and had to be updated manually and both projects redeployed (see PROJECT_STATUS).
  Until decided, repeat that manual update for every new milestone branch. No automation is planned yet.
- **OQ-005 Preview Deployment Protection vs. cross-origin browser calls.** With Vercel Standard Protection
  enabled on the API Preview, browser requests from the web Preview are redirected/denied (HTTP 401) because
  the browser does not carry the API project's Vercel SSO cookie. Decide how Preview verification should work
  (for example per-project protection exceptions, a shared custom domain, or manual verification only).
  No bypass secrets may be committed or shared.
- ~~**OQ-006 Health endpoint cache headers.**~~ Resolved: both health endpoints (including 503 responses) send
  `Cache-Control: no-store` via `NoStoreInterceptor`; ETag is unchanged.

- **OQ-014 Dependency vulnerabilities.** `npm audit` reports 10 findings (3 on the Prisma CLI chain
  `prisma` -> `@prisma/config` -> `effect@3.20.0`, 7 dev-only). Not loaded at runtime (see
  [DEPENDENCY_AUDIT.md](./DEPENDENCY_AUDIT.md)); no change was made. Owner to decide on an `effect` override,
  removing the unused `@nestjs/mau`, a `@nestjs/cli` update, and confirming the Vercel bundle contents.
- **OQ-015 Supabase Data API exposure of the `public` schema.** The agent could not determine from the database
  whether `public` is exposed through the Data API (dashboard setting, not changed). Migrations secure the
  application tables regardless (RLS enabled, `anon`/`authenticated` privileges revoked, `_prisma_migrations`
  revoked from every API role), but `service_role` keeps full privileges on `workflow_component_definitions`
  through Supabase's default ACLs (accepted for now). Owner to confirm the Data API setting in the dashboard and
  decide whether `public` should be removed from the exposed schemas.

## Business rules (from AGENTS.md, still open)

- **OQ-010** Which published workflow configuration version applies to a registration that is pending when a
  new configuration is published.
- **OQ-011** Individual versus group projects (join tables are planned, UI and rules stay simple at first).
- **OQ-012** Provisional policy: UNIVERSITY_ADMIN records official evaluation results.
- **OQ-013** Provisional policy: who must confirm completion and which conditions are required.
