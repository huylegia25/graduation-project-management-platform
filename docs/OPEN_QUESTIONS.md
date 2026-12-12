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
- **OQ-005 Preview Deployment Protection vs. cross-origin browser calls.** With Vercel Standard Protection
  enabled on the API Preview, browser requests from the web Preview are redirected/denied (HTTP 401) because
  the browser does not carry the API project's Vercel SSO cookie. Decide how Preview verification should work
  (for example per-project protection exceptions, a shared custom domain, or manual verification only).
  No bypass secrets may be committed or shared.
- ~~**OQ-006 Health endpoint cache headers.**~~ Resolved: both health endpoints (including 503 responses) send
  `Cache-Control: no-store` via `NoStoreInterceptor`; ETag is unchanged.

## Business rules (from AGENTS.md, still open)

- **OQ-010** Which published workflow configuration version applies to a registration that is pending when a
  new configuration is published.
- **OQ-011** Individual versus group projects (join tables are planned, UI and rules stay simple at first).
- **OQ-012** Provisional policy: UNIVERSITY_ADMIN records official evaluation results.
- **OQ-013** Provisional policy: who must confirm completion and which conditions are required.
