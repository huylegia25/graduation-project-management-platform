# Demonstration guide

## Local walkthrough

Use Node.js 24.x and install each application's locked dependencies with `npm ci` if needed. In `apps/api`, run `npm run build` and then `npm run local:integration`. This starts PostgreSQL on loopback, replays the migrations, seeds the workflow definitions and runs the API with temporary credentials and private file storage. Take the account details from the launcher's temporary credentials file.

Start the web app from `apps/web` in PowerShell.

```powershell
$env:VITE_API_BASE_URL = 'http://127.0.0.1:3100'
npm run dev -- --host 127.0.0.1 --port 5173
```

| Step | Role and action | Expected evidence |
| --- | --- | --- |
| 1 | Platform Admin opens Universities and creates a synthetic university with its initial University Admin. | Platform dashboard total increases. The first login requires a password change. |
| 2 | University Admin creates a lecturer and two students, then creates an active term. In the term's Workflow page, enable topic registration with a lecturer preference and approval, weekly reporting with late submissions allowed for the demo, final document submission for PDF, and completion requiring evaluation and both confirmation roles. Save and publish. | Catalog settings are validated and workflow version 1 is published. |
| 3 | Student representative opens My registrations, selects the lecturer and adds the second student. Sign in as the second student and confirm from the registration. | The invite appears in Notifications. The lecturer can approve after all members confirm. |
| 4 | Lecturer opens Assigned registrations and approves. | The project lists both students and the supervisor and has a snapshot of the pinned configuration. |
| 5 | Student opens My projects and submits a report plus a small synthetic PDF. Lecturer opens Supervised projects and approves both. | Students see the outcomes in Notifications and the project history. An authorized download returns the private file. |
| 6 | University Admin records an evaluation. Both students and the supervisor confirm from the project dialog. University Admin completes the project. | The project shows a completed, read-only state. Participants receive a completion notice. |
| 7 | University Admin publishes another active term with topic registration. Sign back in as a graduated student. | The student can read the completed project, evaluation and file history. Registration for a new project is blocked across terms. |

For a shorter alternative, use a published term with Topic Registration disabled and create the project directly as University Admin. Use `BIWEEKLY` when demonstrating a different schedule. Sign out before switching roles or use separate browser profiles. The browser keeps sessions in memory, so reloading may require a new sign-in. Stop the temporary environment with `npm run local:integration:stop` from `apps/api` after the demo.

## Defense fixtures

The defense uses eight accounts to show all four roles, a two-student group and two university configurations. The two `[DEMO]` universities use synthetic identities and the existing Platform Admin provisions them through the application. The local walkthrough can use the disposable launcher.

| Scope | Accounts | Configuration and demonstration |
| --- | --- | --- |
| Platform | One Platform Admin | Provision both synthetic universities and their initial University Admins. Keep this account in the operator's custody. |
| Demo University A | One University Admin, one lecturer, two students | Publish an active term covering demo day with online registration and lecturer approval, `WEEKLY` reporting (allow late submissions for repeatable rehearsal), a PDF submission cap of 1 MiB, and completion requiring evaluation and both confirmation roles. Run the group invitation through completion and download. Add a second active term with online registration for the graduation restriction check. |
| Demo University B | One University Admin, one lecturer, one student | Publish an active term with Topic Registration disabled and `BIWEEKLY` reporting. Use direct creation through University Admin and assign the lecturer and student. Show the biweekly schedule and use the B student for denial checks against A's project, document and notice. |

Use reserved synthetic identifiers and independent passwords. Keep the final credentials in the owner's vault and use separate browser profiles or sign out between roles. The [Production handover runbook](PRODUCTION_HANDOVER.md) contains the hosted smoke record.

### Production demo accounts

| Tenant | Role | Sign-in identifier |
| --- | --- | --- |
| Platform | Platform Admin | Existing bootstrapped account in the owner's vault |
| Demo University A | University Admin | `defense.admin.a@example.test` |
| Demo University A | Lecturer | `defense.lecturer.a@example.test` |
| Demo University A | Student representative | `defense.student.a@example.test` |
| Demo University A | Group member | `defense.member.a@example.test` |
| Demo University B | University Admin | `defense.admin.b@example.test` |
| Demo University B | Lecturer | `defense.lecturer.b@example.test` |
| Demo University B | Student | `defense.student.b@example.test` |

### Production defense walkthrough

1. Open the stable [Production Web](https://graduation-project-management-platf-rose.vercel.app) domain. Use the Platform Admin's Universities list to show `[DEMO] University A - Online workflow` and `[DEMO] University B - Direct workflow`.
2. Sign in as `defense.student.b@example.test` and open My projects → `[DEMO] Biweekly Archive Workflow - Active`. Show the active project and biweekly reporting schedule. The University B administrator created it directly with Topic Registration disabled. Keep it active for the defense.
3. Use a separate session for `defense.member.a@example.test`. From My projects, open the completed `[DEMO] Group Library Workflow`. Show the evaluation and approved report in read-only history, download `synthetic-defense-report.pdf` and open Notifications to show the completion notice. The student's graduated status blocks new registration. [Hosted results](PRODUCTION_HANDOVER.md#focused-hosted-demo-result)
4. Use the University Admin and Lecturer accounts if you need to show the published workflows and assigned projects. Preserve the two projects and the graduation state for repeated walkthroughs. Use the disposable local walkthrough if you need to replay an invitation or project completion from the start.

### Hosted screenshot checklist

1. `prod-01-completed-private-pdf.png` — From the Production Web domain, show University A's completed, read-only project and its authorized synthetic PDF download. Keep browser developer tools, tokens and credentials out of the capture.
2. `prod-02-active-biweekly.png` — From the Production Web domain, show University B's active project with its biweekly reporting schedule. This records the second configuration available for the live defense.

Use the existing M3–M8 screenshots for earlier administration, workflow, registration, reporting, completion and dashboard steps. These two Production captures are pending; the hosted API outcomes are already recorded.

## API reference

The OpenAPI UI is at `/api/v1/docs` and JSON at `/api/v1/docs-json` on eligible local and Preview deployments. For sign-in and Bearer authentication, use the [authentication guide](../../apps/web/src/features/auth/README.md) and [authentication API material](../report-materials/M2_AUTHENTICATION_TENANT_AUTHORIZATION.md).

| API area | Reference |
| --- | --- |
| Health and standardized errors | [M1 foundation](../report-materials/M1_BACKEND_FOUNDATION_DATABASE.md) |
| Universities, users and terms | [M3 evidence](MILESTONE_3_EVIDENCE.md) |
| Catalog, draft and publish | [M4 evidence](MILESTONE_4_EVIDENCE.md) |
| Registrations, assignments and snapshots | [M5 evidence](MILESTONE_5_EVIDENCE.md) |
| Progress reports and documents | [M6 evidence](MILESTONE_6_EVIDENCE.md) |
| Evaluation, confirmations and completion | [M7 evidence](MILESTONE_7_EVIDENCE.md) |
| Notifications | [M8 evidence](MILESTONE_8_EVIDENCE.md) |

## Hosted Preview after owner approval

For a separate invited rehearsal, use the existing Vercel Web and API projects with a matching branch Preview pair. Reuse Supabase Development with a dedicated synthetic demo university and demo-only files if the owner approves logical isolation within that database. If physical isolation is required, use a separate demo Supabase project only if the owner approves and a Free slot is available. Keep Preview isolated from Production. Supabase Free currently allows two active projects within its eligibility limits, 500 MB database and 1 GB file storage per project, and may pause after a week of inactivity. Vercel Hobby is free for eligible personal, non-commercial use within its limits. Reusing the existing eligible setup can cost $0. Confirm available capacity and wake the database before the presentation. [Supabase pricing](https://supabase.com/pricing) · [Supabase Free project limits](https://supabase.com/docs/guides/platform/billing-on-supabase) · [Vercel Hobby](https://vercel.com/docs/plans/hobby)

1. **Confirm the migration target.** Use the Supabase transaction pooler in API runtime `DATABASE_URL` and the session pooler or direct connection in operator-only `DIRECT_URL`. Confirm both references identify the approved non-Production project before any write. From `apps/api`, run `npx prisma migrate status`. The verified Development project is current with ten migrations, including `20261225120000_create_notifications`. An empty dedicated project needs all ten migrations. For a newly approved target, run `npx prisma migrate deploy` after confirming the pending history, then `npx prisma migrate status` and `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`. Preserve the approved Data API settings and existing grants. [Supabase pooling](https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits) · [Prisma 7 pooler configuration](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/databases-connections/pgbouncer)
2. **Prepare the catalog and demo accounts.** Build the API locally. Reuse the existing catalog and Platform Admin where available. For an empty approved demo project, use the guarded seed and bootstrap dry runs, followed by their separately approved apply commands with `SEED_EXPECTED_PROJECT_REF`. Use the Platform Admin to provision the demo university and the University Admin to provision lecturer and student accounts. Distribute temporary credentials privately, change them at first login and use synthetic records throughout. [Seed and bootstrap commands](../../README.md#database-migrations-and-seed)
3. **Configure only the matching Preview pair.** Use Node.js 24.x and the existing roots `apps/api` and `apps/web`. On API Preview scope, set `DATABASE_URL`, `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER`, `AUTH_JWT_AUDIENCE` and `FRONTEND_URL` with the exact bare Web Preview origin. Use authentication settings dedicated to the non-Production environment. On Web Preview, set `VITE_API_BASE_URL` to the API Preview origin, without `/api/v1`, and leave `VITE_AUTH_ENABLED` unset. Use stable branch aliases if both projects provide them. Redeploy both after any environment changes.
4. **Enable private file handling.** Verify the `project-documents` bucket exists and is private in the approved project. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` on the API Preview only and set `DOCUMENT_STORAGE_BUCKET` if the bucket has a different name. Leave `DOCUMENT_STORAGE_DIR` unset on Vercel. Use a 1 MiB PDF setting and a small PDF for the demo. The existing hosted upload default is 3 MiB and the effective limit also respects the project's snapshot. [Supabase private buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals) · [Vercel Function limits](https://vercel.com/docs/functions/limitations)
5. **Verify as the intended viewer.** Record both Ready URLs, commit, migration status, API and database health, exact allowed CORS origin and a denied unlisted origin. In the browser verify sign-in, Swagger on Preview, the walkthrough above, inbox read, and an authorized upload/download with a denied cross-tenant download. Check Vercel Deployment Protection in that browser. An OPTIONS Allowlist can admit preflight only. The actual API request still needs access. If protection blocks real calls, obtain approval for a suitable Preview-only access arrangement or use the local demo. Keep bypass credentials out of client code, URLs in reports and recordings. [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection) · [OPTIONS Allowlist](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/options-allowlist)
6. **Rollback or clean up.** If verification fails, stop demo traffic and restore the previous working Web/API Preview pair and Preview-scoped settings. Retain the additive migration during application rollback. After the demo, deactivate demo accounts and revoke sessions. Inventory demo file objects against their document metadata before any authorized removal, and archive retained academic records. For a dedicated environment, retire its access and credentials after preserving required evidence. Keep the shared Development schema and genuine records intact.

The M8 migration is applied and verified on Supabase Development. The intended audience, Preview access arrangement, synthetic hosted accounts and private file storage are separate owner decisions.

## Protected Preview or public Production

| Option | Audience and cost | Remaining configuration |
| --- | --- | --- |
| Existing protected Preview | Owner-led or invited review. Reuse the existing deployment and Development database at no additional cost within plan limits. | Verify the latest Web/API Preview pairing, exact CORS and browser access to both projects. Authorize synthetic accounts and private Development storage. A successful deployment check alone gives no evidence of authenticated browser access. |
| Public Production domains with isolated data | External reviewers can open a stable URL when the Production-domain protection policy permits it. Academic actions require application login. | The owner approved the Production defense fixtures. Use the [Production walkthrough](#production-defense-walkthrough) and retain the approved demo records. |

Keep the disposable local walkthrough available as a fallback. Supabase Free has project and usage limits and can pause after inactivity. Vercel Hobby is for eligible personal, non-commercial use. [Supabase pricing](https://supabase.com/pricing) · [Vercel Hobby](https://vercel.com/docs/plans/hobby) · [Deployment Protection](https://vercel.com/docs/deployment-protection)
