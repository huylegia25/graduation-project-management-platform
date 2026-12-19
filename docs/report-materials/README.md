# Final Report materials: Milestones 0, 1 and 2

Retrospective, documentation-only collection of technical evidence for the graduation Final Report. It was compiled from
[PROJECT_STATUS.md](../PROJECT_STATUS.md), [DECISIONS.md](../DECISIONS.md), [ERD.md](../database/ERD.md), the Prisma
schema and migrations, the source code and Git history. No test, build, deployment or database command was run to
produce it; every number below is copied from the historical record.

| File | Content |
|---|---|
| [M0_PLATFORM_FOUNDATION.md](./M0_PLATFORM_FOUNDATION.md) | Stack, repository, architecture, deployment, environments, health verification |
| [M1_BACKEND_FOUNDATION_DATABASE.md](./M1_BACKEND_FOUNDATION_DATABASE.md) | Database design and ERD, Prisma and migrations, component catalog, database security, API foundation, tests |
| [M2_AUTHENTICATION_TENANT_AUTHORIZATION.md](./M2_AUTHENTICATION_TENANT_AUTHORIZATION.md) | Requirements, permission matrix, auth ERD, sequence and activity diagrams, frontend architecture, endpoints, tests, limitations |
| [FIGURES_AND_SCREENSHOTS.md](./FIGURES_AND_SCREENSHOTS.md) | Figure list with suggested captions and a screenshot checklist |

## Evidence legend

| Tag | Meaning |
|---|---|
| **[A]** | Executed by the coding agent locally; recorded in PROJECT_STATUS.md |
| **[O]** | Executed manually by the project owner (hosted Preview or Production); the agent did not observe it |
| **[C]** | Established by reading code or committed documents (not an execution result) |
| **[U]** | Not verified; stated as a limitation |

## Milestone baseline

| Milestone | Merge commit (`main`) | Date | Pull request |
|---|---|---|---|
| M0 Platform foundation | `cdf2a53` (docs close `f3d78c8`) | 2026-12-13 | #1, #2 |
| M1 Backend foundation and database | `a0e51f8` (docs close `62a246a`) | 2026-12-19 | #3, #4 |
| M2 Authentication and tenant authorization | `892fd72` (docs close `e8399e9`) | 2026-12-19 | #5, #6 |

Code paths in these files describe the state at `892fd72`. Milestone 3 files that now exist in the working tree
(`apps/api/src/administration/`, `apps/web/src/features/admin/`, migration `20261219120000_create_academic_terms`) are
out of scope here; see [../reports/MILESTONE_3_EVIDENCE.md](../reports/MILESTONE_3_EVIDENCE.md).

## Cross-cutting caveats to state in the report

- Production runs **Option A**: no database, authentication intentionally unavailable (D-020). Real sign-in was verified
  only on local, disposable and Supabase Development/Preview environments.
- Hosted tests were run by the owner; Vercel Deployment Protection returned HTTP 302 to the agent, so the agent never ran
  hosted tests.
- Screenshots referred to in the status file were viewed by the owner and are **not stored in the repository**; do not
  cite them as attached evidence. See the checklist for what must be captured again.
- The three university scenarios in AGENTS.md are design/test scenarios, not validated real-world regulations.
