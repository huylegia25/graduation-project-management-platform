# Graduation Project Management Platform

## AI Agent Project Instructions

- **Version:** 1.1
- **Project:** Design and Implementation of a Configurable Workflow-Based Graduation Project Management Platform for Universities

## 1. Purpose and Working Rules

You are the coding agent working inside the VS Code workspace for this Capstone project.

Your responsibility is to help design, implement, test, and document the application incrementally. Do not attempt to generate the entire application in one unreviewed operation.

Before changing code:

1. Inspect the existing repository, package files, folder structure, and current implementation.
2. Read this instruction file and any AGENTS.md / project instruction files.
3. Identify the current milestone and summarize the files or modules that need to change.
4. Propose a short implementation plan before making broad or cross-module changes.
5. Preserve existing working code unless a change is required.

After making changes:

1. Run relevant linting, type-checking, tests, and builds that are available.
2. Fix errors caused by your changes.
3. Report exactly what was changed, what commands were run, and which checks passed or failed.
4. Do not claim that a command or test succeeded unless you actually ran it and observed success.
5. Mention any remaining assumptions, limitations, or manual steps.

Do not silently invent business rules. If a decision affects the database structure, permissions, workflow state, or project lifecycle and is not specified below, record it in docs/OPEN_QUESTIONS.md and ask the user before implementing an irreversible decision. For low-impact details, choose a sensible default and document it.

The user prefers explanations and progress reports in Vietnamese. Use English for source-code identifiers, database table/column names, API paths, comments where appropriate, and technical documentation unless the user requests otherwise.

## 2. Project Purpose

Build a centralized web-based graduation project management platform for multiple universities.

**Official project title:**  
_Design and Implementation of a Configurable Workflow-Based Graduation Project Management Platform for Universities_

The main objective is to provide one reusable platform that allows different universities to manage graduation projects using workflows configured to match each institution's regulations.

The platform must support different university procedures without developing a separate application for every university.

Examples:

- University A enables online topic registration and weekly progress reports.
- University B does not use online topic registration; its University Administrator creates project records directly.
- University C enables progress reporting but requires biweekly reports instead of weekly reports.

These are representative scenarios for system design and testing. Do not claim that they are officially validated regulations of real universities unless the user supplies evidence.

## 3. Technology Stack and Architecture

Use the following stack unless the user explicitly approves a change:

### Frontend

- React
- TypeScript
- Vite
- Material UI (MUI) for UI components
- React Router for client-side routing
- React Hook Form and Zod for forms and validation
- Axios or a consistently used typed API client for HTTP requests

### Backend

- Node.js 24.x LTS, consistent across local development and Vercel
- TypeScript (preserve the installed compatible version)
- NestJS 12.x
- ESM (ES Modules); preserve NodeNext-compatible imports
- npm with committed package-lock.json files
- Vitest for backend testing
- REST API
- Swagger / OpenAPI for API documentation
- JWT-based authentication with refresh-token handling where appropriate
- Role-based authorization using NestJS guards and decorators

### Database

- PostgreSQL
- Prisma ORM using the current stable release at implementation time
- Use the official Prisma documentation for the installed major version.
- For Prisma 7 or later, do not copy legacy Prisma 6 setup examples. Driver adapters and client initialization may differ by major version.
- Use database migrations for schema changes.

### Development and Quality

- Git and GitHub
- Docker Compose for optional local PostgreSQL development and isolated testing. Supabase Development is the preferred shared integration database. Docker is not a prerequisite when Supabase Development credentials are available.
- Linting and formatting: Oxlint (type-aware) and Prettier for `apps/api`; ESLint for `apps/web` (approved decision, see docs/DECISIONS.md)
- Vitest for backend tests, and appropriate React testing tools for frontend tests

### Architecture

- Use a modular monolith for the backend.
- Keep frontend and backend as separate applications.
- Do not introduce microservices unless the user explicitly requests and approves them.
- Keep business logic in services, HTTP handling in controllers, database access behind a clear service/repository boundary, and validation in DTOs/schemas.
- Use dependency injection consistently in NestJS.
- Keep frontend API calls separate from page components.

Suggested repository layout:

```text
/
├── apps/
│   ├── web/                       React + TypeScript + Vite
│   └── api/                       NestJS REST API
├── docs/
│   ├── requirements/
│   ├── architecture/
│   ├── diagrams/
│   ├── database/
│   ├── OPEN_QUESTIONS.md
│   └── DECISIONS.md
├── infra/
│   └── compose.yaml               Optional local development services
├── .github/
│   └── copilot-instructions.md    Optional VS Code / Copilot project instructions
├── AGENTS.md                      Cross-agent project instructions
├── .gitignore
└── README.md
```

Do not create every folder blindly. Create folders when the related work begins.

### Known Vercel Runtime Compatibility

- A Vercel HTTP 500 INTERNAL_FUNCTION_INVOCATION_FAILED issue was resolved by replacing top-level `await bootstrap()` with `void bootstrap()` in `apps/api/src/main.ts`. The user verified the fix on Preview and Production.
- Preserve the working ESM bootstrap and import conventions. Do not reintroduce top-level await in the entry point or change the module system without explicit approval and hosted verification.
- Preserve Node.js 24.x across both applications and Vercel projects; inspect package engine requirements before dependency changes.

### Deployment Strategy: Build and Deploy Incrementally

The user explicitly wants an incremental delivery workflow: implement a small, working slice, deploy it to hosted environments, verify it online, and only then proceed to the next milestone. Do not postpone deployment until the end of the project.

**Preferred hosting architecture for this Capstone:**

- GitHub: single monorepo and source of truth.
- Vercel Project 1: frontend, root directory apps/web.
- Vercel Project 2: NestJS backend/API, root directory apps/api. Vercel currently supports NestJS deployments as a Node.js Function. Keep the API compatible with serverless execution: avoid relying on a permanently running process, in-memory sessions, local persistent files, or long-running background jobs.
- Supabase: managed PostgreSQL database and Storage for private project documents. Use Prisma for database access and migrations.
- Authentication: implement the agreed application roles and authorization in the NestJS backend. Do not automatically replace this with Supabase Auth unless the user approves the design change.
- Optional local development: Docker Compose PostgreSQL may be used for offline/local development, but hosted Supabase development is the preferred shared integration environment. Do not make local Docker a prerequisite for every developer if Supabase credentials are configured.

**Vercel deployment workflow:**

- Connect both Vercel projects to the same GitHub repository, each configured with its own Root Directory.
- Use feature branches and pull requests for work in progress.
- Pushes/PRs should create Preview deployments for frontend and API where the Vercel configuration permits.
- Merge to main only after review and checks; main is the Production branch and triggers production deployment.
- Configure separate environment variables for Development/Preview and Production. Never put secrets in source control.
- Keep the frontend API base URL configurable per environment.
- Verify the deployed frontend can reach the matching deployed API and that browser CORS settings are correct.

**Supabase environment and migration workflow:**

- Keep separate Supabase projects for development/staging and production when available. Never use the production database for routine agent experiments.
- Store schema changes as committed, ordered database migrations. Prefer Prisma migrations as the canonical schema history; if Supabase CLI configuration or SQL migrations are also used, clearly document which system owns each change and avoid duplicate/conflicting migrations.
- Apply migrations to the development/staging project first, verify the application, then apply the same reviewed migration to production. Never automatically run destructive migrations against production.
- Keep private file buckets private and authorize uploads/downloads through the backend or narrowly scoped signed URLs.
- For Vercel/serverless database connections, use the appropriate Supabase pooler/connection mode and current Prisma adapter guidance. Keep migration connections separate from runtime pooled connections when required. Do not guess connection-string formats; follow current official Supabase and Prisma documentation.
- Be aware that Supabase Free projects may pause after inactivity; do not promise always-on availability on the Free plan. Confirm current quotas and pricing before committing the user to paid services.

**Incremental deployment gates:**

1. Milestone 0: deploy a minimal frontend and API health endpoint; verify both hosted URLs. Provision Supabase development project and verify connectivity.
2. After each later milestone, deploy the working slice to Preview/staging, run smoke tests against hosted services, and report the frontend URL, API URL, database migration status, test results, and known issues.
3. Promote to Production only when the user approves or when the agreed branch/CI policy explicitly permits it. Do not silently deploy experimental or destructive changes to production.
4. A milestone is not considered complete merely because local code builds; it must also pass the agreed hosted verification, unless the user explicitly defers deployment.
5. Maintain backward-compatible database migrations where practical. For any destructive or data-loss migration, explain the impact and obtain explicit approval before applying it to production.

If Vercel Functions prove unsuitable for a specific backend capability (for example, a persistent worker, long-running job, or unsupported runtime dependency), explain the reason and propose a separate Node.js host such as Render rather than silently changing architecture.

## 4. Users, Roles, and Tenancy

The application has exactly four primary user roles:

### PLATFORM_ADMIN

- Platform-level administrator.
- Manages university records.
- Creates and manages University Administrator accounts.
- Can access platform-level information.
- Does not belong to a university; university_id may be NULL.

### UNIVERSITY_ADMIN

- Belongs to one university.
- Manages lecturers and students belonging to that university.
- Manages academic terms.
- Manages graduation project records and assignments.
- Configures available workflow components for academic terms.
- Records official evaluation results under the current provisional design.

### LECTURER

- Belongs to one university.
- Reviews registration requests assigned to them.
- Supervises assigned project(s).
- Reviews progress reports and submitted documents.
- Provides feedback and requests revisions.
- Confirms project completion when applicable.

### STUDENT

- Belongs to one university.
- Submits topic registration requests when enabled.
- Submits progress reports.
- Uploads final project documents.
- Views feedback, notifications, and project status.
- Confirms project completion when applicable.

**Multi-university isolation is a critical requirement:**

- A UNIVERSITY_ADMIN, LECTURER, or STUDENT must only access data belonging to their own university.
- PLATFORM_ADMIN has platform-level access according to explicit permissions.
- Derive university scope from the authenticated user on the server. Never trust a client-supplied university_id as proof of authorization.
- Apply tenant filtering to every relevant query, update, delete, file download, and nested resource lookup.
- Validate that related records (student, lecturer, project, term, registration request, document) belong to the same university.
- Add automated tests that attempt cross-university access and verify that access is denied.
- Do not rely only on frontend route hiding for security.

**Account lifecycle:**

- University onboarding is handled outside the application through an institutional partnership process.
- A Platform Administrator creates the university record and the initial University Administrator account.
- There is no public self-service university registration flow.
- University Administrators manage lecturer and student accounts within their own university.
- Avoid permanently deleting academic users or project history when deactivating accounts. Prefer an active/inactive state where appropriate.

## 5. Workflow Component Design

This is the central feature of the Capstone.

Important distinction:

- Workflow component DEFINITIONS are built and maintained by the development team as part of the software.
- University Administrators do NOT create, edit, or delete component definitions through the application.
- University Administrators can only select predefined components and configure settings explicitly supported by those components.

Examples of predefined components:

- TOPIC_REGISTRATION
- PROGRESS_REPORTING
- FINAL_DOCUMENT_SUBMISSION
- PROJECT_COMPLETION

Design rules:

1. Store component definitions in a platform-level catalog or equivalent controlled seed/configuration mechanism.
2. Each definition should have a stable key, display name, version, active state, and a validation/configuration schema.
3. University workflow configuration is associated with an academic term.
4. A configuration contains enabled/disabled state and validated settings for each selected component.
5. Support draft and published configuration states where appropriate.
6. Only published configurations are applied to newly created projects.
7. Validate settings on the backend. Never trust frontend-only validation.
8. Do not allow a university to activate a component that is unavailable or inactive in the platform catalog.
9. A university can only configure its own academic terms.
10. Record who created or published a configuration and when.

Configuration examples:

- TOPIC_REGISTRATION: whether online topic registration is enabled and whether lecturer approval is required.
- PROGRESS_REPORTING: frequency such as WEEKLY or BIWEEKLY, deadlines, and supported submission rules.
- FINAL_DOCUMENT_SUBMISSION: supported document types and maximum file size.
- PROJECT_COMPLETION: required confirmations and other supported completion conditions.

Do not create an arbitrary visual workflow builder or allow administrators to write executable code. This project uses predefined reusable components with controlled settings.

### Project Workflow Snapshot

- When a project is created, copy the published workflow settings that apply to it into a project-specific snapshot.
- Existing projects must not silently change when a University Administrator publishes a new configuration for a later project or term.
- Project activity services must read the project's snapshot, not merely the latest university configuration.
- Snapshot records should preserve the component key, enabled state, settings, and relevant version information.
- Treat a project's snapshot as immutable after creation, except through an explicitly authorized and audited migration process.

## 6. Academic Terms and Project Management

Academic terms belong to a university.

University Administrators can:

- Create and update academic terms.
- Maintain term dates and status.
- Manage students and lecturers for their institution.
- Create project records directly when online registration is disabled.
- Review and manage project records and assignments.

Projects:

- Belong to exactly one academic term.
- Are associated with one university through that term.
- Have a lifecycle status, such as IN_PROGRESS, UNDER_REVIEW, COMPLETED, or CANCELLED.
- Have a creation source, such as ONLINE_REGISTRATION or ADMIN_CREATED.
- Have student assignment(s), supervising lecturer assignment(s), and a workflow snapshot.

Use join tables such as project_students and project_supervisors if this is the chosen schema. This preserves room for group projects or multiple supervisors. Do not hard-code a one-to-many assumption into unrelated logic.

For the first usable version, keep the user interface and business rules simple. Record unresolved decisions about individual versus group projects in docs/OPEN_QUESTIONS.md.

## 7. Graduation Project Activities

### A. Online Topic Registration

- Before a project exists, online topic registration is available only if TOPIC_REGISTRATION is enabled in the applicable published academic-term workflow configuration.
- Record in docs/OPEN_QUESTIONS.md which published configuration version applies if a registration is pending when a new configuration is published. Obtain user approval before implementing this policy.
- After project creation, project activities must use the immutable project workflow snapshot.
- A student submits a proposed topic and any required lecturer preference.
- The request begins in PENDING status.
- A lecturer authorized to review the request can approve, reject, or request revision.
- A revision request must preserve the request history and feedback.
- When approved, create the project, assignments, and workflow snapshot atomically in a database transaction.
- Prevent duplicate or conflicting registrations according to clearly documented business rules.

### B. Direct Project Creation

- Used when online topic registration is disabled or the university's configured process requires administrative creation.
- University Administrator creates the project and assigns the relevant student(s) and lecturer(s).
- The project receives the applicable workflow snapshot.

### C. Progress Reporting

- Available only when PROGRESS_REPORTING is enabled for the project.
- Students submit reports according to the project's snapshot settings.
- Support at least WEEKLY and BIWEEKLY configuration values in the initial design.
- Store reporting period, due date, submission time, content, status, and review feedback.
- Lecturers can review reports and approve or request revision.
- Keep previous submissions and feedback where revisions are supported.
- Do not allow students to review their own reports or lecturers to review projects they are not assigned to.

### D. Final Document Submission

- Available only when FINAL_DOCUMENT_SUBMISSION is enabled.
- Store file metadata in PostgreSQL and the file content in a storage service (local storage for development is acceptable).
- Do not store large uploaded files directly in ordinary database columns.
- Validate file type, size, authorization, and project association on the backend.
- Do not expose private files through unrestricted public URLs.
- Preserve document versions and review history where applicable.

### E. Evaluation and Defense

- The project defense takes place in person/outside the platform.
- Do not build video conferencing or online defense functionality unless explicitly requested.
- The platform records the official evaluation information and relevant date/comments.
- The current provisional design assigns result entry to UNIVERSITY_ADMIN. This is not a confirmed business rule; document it and keep authorization easy to change.
- Do not invent grading policies, weighting, or pass thresholds.

### F. Completion

- Students and supervising lecturers may confirm completion in the platform.
- The system should check required evaluation and confirmation conditions before setting a project to COMPLETED.
- The exact confirmation policy is provisional. Document it in docs/OPEN_QUESTIONS.md and keep the policy configurable or easy to change.
- Prevent duplicate confirmations by the same user for the same project.

### G. Notifications and Dashboards

- Notify relevant users about registration decisions, revision requests, report feedback, document feedback, and important status changes.
- Provide dashboards according to role.
- Notifications must not leak information across universities.

## 8. Functional Requirements to Preserve

Implement the following functional areas:

Authentication and authorization:

- Login and logout.
- Secure password hashing.
- Role-based access control.
- University-level data isolation.
- Protected API routes.

Platform administration:

- Manage university records.
- Create and manage University Administrator accounts.

University administration:

- Manage lecturer and student accounts.
- Manage academic terms.
- Manage graduation project records and assignments.
- Configure workflow components for academic terms.
- Create projects directly when permitted.
- Record evaluation information under the provisional policy.

Lecturer:

- View assigned students and projects.
- Review assigned registration requests.
- Approve, reject, or request registration revisions.
- Review progress reports and provide feedback.
- Review final documents and provide feedback.
- Confirm completion when applicable.

Student:

- View their project information and workflow activities.
- Submit topic registration when enabled.
- Submit progress reports when enabled.
- Upload final documents when enabled.
- View lecturer feedback and notifications.
- Confirm completion when applicable.

Supporting:

- Role-specific dashboards.
- In-app notifications.
- Document and submission history.
- Audit logs for important administrative and academic changes.

Do not add unrelated features such as payments, public university signup, online defense meetings, chat, or AI grading unless requested.

## 9. Non-Functional Requirements

### Security

- Hash passwords securely; never store plaintext passwords.
- Keep secrets in environment variables and exclude .env files from Git.
- Validate authentication and authorization on the backend.
- Enforce university data isolation server-side.
- Validate uploaded files and restrict access.
- Use HTTPS in deployed environments.
- Avoid leaking stack traces, passwords, tokens, or sensitive data in API responses and logs.

### Data Integrity

- Use primary keys, foreign keys, unique constraints, indexes, and transactions.
- Use transactions for multi-step operations such as registration approval and project creation.
- Do not silently discard historical academic records.
- Store dates in a consistent format and handle timezone/display rules deliberately.

### Maintainability

- Use modular NestJS modules.
- Keep controllers thin and place business logic in services.
- Use DTOs and validation.
- Use typed API contracts.
- Keep reusable frontend components separate from feature pages.
- Avoid duplicated business rules.

### Performance and Usability

- Use pagination for potentially large lists.
- Avoid unnecessary database queries and N+1 patterns.
- Provide loading, empty, success, and error states in the UI.
- Build responsive layouts for common desktop and tablet widths.
- Keep navigation appropriate to each role.

### Testing

- Add unit tests for important services and business rules.
- Add API integration tests for critical flows.
- Add tenant-isolation tests.
- Test workflow-enabled and workflow-disabled paths.
- Test registration approval, reporting frequency, document authorization, and completion conditions.
- Do not claim test coverage or passing tests without running them.

## 10. Database and Domain Model

Use UUID primary keys unless there is a documented reason not to.

Core tables/entities expected:

- universities
- users
- academic_terms
- workflow_component_definitions
- workflow_configurations
- workflow_configuration_components
- projects
- project_students
- project_supervisors
- project_workflow_snapshots
- project_workflow_component_snapshots
- registration_requests
- progress_reports
- project_documents
- evaluations
- completion_confirmations
- notifications
- audit_logs

**Important data rules:**

- PLATFORM_ADMIN has no university_id.
- Other user roles belong to one university.
- Academic terms belong to one university.
- Projects belong to one academic term.
- A published workflow configuration belongs to an academic term.
- Each project has one applicable workflow snapshot.
- Workflow component snapshots retain a copy of the settings applied to the project.
- Every academic/project-related record must be traceable to its university through validated relationships.
- Use unique constraints to prevent duplicate assignments, duplicate component rows, and duplicate completion confirmations.
- Add indexes for common filters such as university, role, academic term, project status, report status, and notification read status.

Do not generate a database schema that contradicts the workflow snapshot rules or tenant-isolation rules.

## 11. API and Frontend Conventions

### API

- Use a versioned prefix such as /api/v1.
- Use REST conventions consistently.
- Use DTO validation and consistent error responses.
- Use Swagger/OpenAPI to document endpoints.
- Do not expose internal database stack traces.
- Check role and university ownership for every protected operation.
- Avoid accepting sensitive fields such as role, university_id, project ownership, or approval status from untrusted clients without server-side authorization and validation.

### Frontend

- Organize code by feature/domain rather than putting all screens in one folder.
- Use a shared API client and typed response models.
- Use route guards for navigation convenience, but remember that backend guards are the real security boundary.
- Use forms with validation and readable error messages.
- Hide or disable workflow activities that are not enabled for the relevant project, but also enforce the same rules on the backend.
- Do not hard-code university-specific workflow behavior in React components.
- Use configuration returned by the backend to decide which project activities are available.

## 12. Git, Environment, and Project Hygiene

- Keep .env, credentials, tokens, private keys, database dumps, and uploaded private files out of Git.
- Provide .env.example with placeholder values and setup instructions.
- Commit package-lock.json if using npm.
- Use meaningful commit messages.
- Do not force-push, rewrite Git history, delete branches, or remove user data without explicit approval.
- Do not reset or drop a database unless the user explicitly approves it.
- Before destructive migrations or database resets, stop and explain the impact.
- Keep README.md updated with prerequisites, setup, environment variables, run commands, tests, and migration commands.
- Keep architecture decisions and unresolved business rules in docs/DECISIONS.md and docs/OPEN_QUESTIONS.md.

### Environment Variable Conventions

| Variable | Application | Classification | Purpose |
|---|---|---|---|
| VITE_API_BASE_URL | Frontend | Public config | Environment-specific API base URL |
| DATABASE_URL | Backend | Secret | Runtime PostgreSQL connection |
| DIRECT_URL | Backend / migration tooling | Secret | Separate migration connection, when needed |
| FRONTEND_URL | Backend | Config | Comma-separated allowed frontend origins (bare origins only) |
| DATABASE_SSL_CA | Backend | Config (optional) | PEM CA overriding the embedded Supabase Root 2021 CA for database TLS verification |
| PORT | Backend local | Config | Local listening port (3000 by default) |

- Never expose secrets through VITE_ variables; these may be embedded in browser bundles.
- Use the Supabase transaction pooler for serverless runtime connections and a separate direct or session pooler connection for migrations, following the installed Prisma version and current official guidance.
- Local and Preview use Supabase Development. Do not connect Production to Development without explicit user approval. Production database credentials are not yet provisioned or verified.
- Do not require migration credentials in hosted runtime environments unless justified. Do not run migrations automatically on deployment.
- Configure CORS for explicitly allowed environment-specific frontend origins. Do not use unrestricted origins with credentials. Verify matching Preview URLs and deployment protection before testing.
- Never print secret values. Verify .env files are ignored and .env.example files contain placeholders only. On Vercel use Secret for credentials and Config for public URLs.
- Do not merge database-dependent changes into main until Production configuration is ready or a safe, explicitly approved behavior without a database has been verified.

## 13. Implementation Milestones

Build the application incrementally in these milestones:

**MILESTONE 0 — Repository, hosted environments, and developer setup**

- Inspect repository.
- Prepare README and project instructions.
- Prepare frontend/backend folder structure.
- Connect GitHub to two Vercel projects (frontend and API) using the appropriate monorepo root directories.
- Provision Supabase development/staging project and configure secrets.
- Add environment variable examples.
- Confirm the frontend and backend can start locally.
- Preserve existing scaffolds and deployments; add a minimal health endpoint and verify hosted frontend, API, frontend-to-API communication and CORS on Preview.
- Verify Supabase Development connectivity with a read-only query such as SELECT 1. Use only the minimal connection tooling needed; defer formal Prisma schema setup, business tables, migrations and seeds to Milestone 1.
- Do not require Production database connectivity for Milestone 0. Report any missing Production configuration and block unsafe promotion.

**MILESTONE 1 — Backend foundation and database**

- Configure NestJS modules.
- Configure PostgreSQL and Prisma using current official documentation.
- Create initial migrations and seed the predefined workflow component catalog.
- Extend the minimal Milestone 0 health endpoint as needed and add Swagger.
- Add common validation and error handling.

**MILESTONE 2 — Authentication and tenant authorization**

- Implement user authentication.
- Implement role-based guards.
- Implement university-scope enforcement.
- Add tests for cross-university access denial.

**MILESTONE 3 — University and academic administration**

- University management for Platform Administrator.
- University Administrator account management.
- Lecturer and student management.
- Academic term management.

**MILESTONE 4 — Workflow component catalog and configuration**

- Seed and expose predefined component definitions.
- Implement term-level workflow configuration.
- Validate component settings.
- Support draft/publish lifecycle.
- Implement immutable project workflow snapshots.

**MILESTONE 5 — Project management and registration**

- Direct project creation.
- Student registration requests.
- Lecturer review and approval/revision/rejection.
- Atomic project creation and snapshot generation after approval.

**MILESTONE 6 — Project activities**

- Progress reporting schedules and submissions.
- Lecturer report review and feedback.
- Final document uploads and review.
- Notifications.

**MILESTONE 7 — Evaluation and completion**

- Record evaluation data.
- Student and lecturer confirmations.
- Enforce completion conditions.
- Audit important status changes.

**MILESTONE 8 — Dashboards, tests, and documentation**

- Role-specific dashboards.
- Functional and integration tests.
- Tenant isolation tests.
- Test representative university configurations.
- Complete API and user documentation.

Do not start all milestones at once. Work on one milestone or a clearly bounded vertical slice at a time. Keep the app runnable after each milestone. Deploy each completed vertical slice to Preview/staging, run hosted smoke tests, and only promote approved changes to Production. Do not wait until the final milestone to deploy.

## 14. First Task When the Agent Is Started

### Current Project Status (initial baseline, user-reported)

- GitHub monorepo and React/Vite/TypeScript frontend in apps/web already exist.
- NestJS 12 ESM/Vitest backend in apps/api already exists.
- Local Node.js and both Vercel projects use 24.x.
- Supabase Development project graduation-platform-dev has been created; runtime and migration connection strings have been obtained. Verify actual configuration without exposing values.
- Both Vercel projects are connected to the repository with their respective root directories.
- Frontend Production: https://graduation-project-management-platf-rose.vercel.app
- Backend Production: https://graduation-project-management-platf-six.vercel.app
- The bootstrap fix was tested on Preview, merged into main, and verified on Production by the user.
- Remaining work: verify environment variables and Git hygiene, implement minimal health and read-only database connectivity checks, verify frontend-to-API communication and CORS, document setup, and complete Milestone 0 acceptance.
- These are reported baseline facts, not independently verified agent test results. Inspect the repository and hosted environments before relying on them. Do not recreate working resources.
- Create and maintain docs/PROJECT_STATUS.md after approval. Record completed and pending tasks, actual checks, deployment URLs, migration status and blockers. Read it at the start of subsequent sessions and update it after each task.

### Startup procedure

When the user first asks you to start this project:

1. Inspect the repository, existing applications, package files, and installed tools. Do not assume that scaffolding or dependencies already exist.
2. Read README.md, AGENTS.md, and any other project instruction files.
3. Check the available Node.js, npm, and Git versions. Check Docker only if optional local development services are required.
4. Report missing prerequisites and identify setup steps that have already been completed.
5. Identify needed changes and present a plan; wait for explicit user approval before creating or updating:
   - README.md
   - docs/OPEN_QUESTIONS.md
   - docs/DECISIONS.md
   - docs/PROJECT_STATUS.md
   - Environment variable examples
   - The initial project folder structure
6. Include exact setup commands in the approval plan before installing packages or modifying the environment.
7. Consult current official framework, ORM, and hosting documentation. Do not rely on outdated Prisma, NestJS, or deployment examples.
8. Scaffold the frontend and backend only if they do not already exist. Preserve existing working applications.
9. Use Supabase Development as the preferred shared integration database.
10. Configure separate runtime and migration database connections according to current Supabase and Prisma documentation.
11. Treat Docker Compose PostgreSQL as optional for offline development or isolated local testing. Do not make it a prerequisite.
12. Inspect and preserve the two existing Vercel projects connected to the same GitHub monorepo; configure only missing or incorrect settings after approval:
    - Frontend root directory: apps/web
    - Backend root directory: apps/api
13. Configure environment variables securely. Keep Development/Preview and Production credentials separate.
14. Verify that both applications run locally.
15. Deploy the remaining minimal frontend and NestJS API health changes to Preview using a separate branch; do not merge into main without explicit approval.
16. Verify matching hosted Preview URLs, frontend-to-backend communication, CORS configuration, and API-to-Supabase Development connectivity with a read-only query. Do not create business tables or run migrations in Milestone 0.
17. Update README.md with the exact local setup and deployment instructions.
18. Stop after Milestone 0 is complete. Report the results in Vietnamese and propose the next milestone.

Do not implement authentication, university management, workflow configuration, or other business features during the initial setup unless explicitly requested.

Suggested first message from the user:

"Read AGENTS.md and inspect this repository, including docs/PROJECT_STATUS.md if present. Complete only the remaining work of Milestone 0. First report the existing setup, missing prerequisites, proposed changes, commands, environment variables, and verification plan. Wait for my approval before modifying files or hosted resources. Preserve the existing React and NestJS applications, Node.js 24.x, ESM, Vitest, and the working void bootstrap() entry point. Do not recreate the existing Supabase Development or Vercel projects. Docker PostgreSQL is optional. Verify environment configuration without exposing secrets, add minimal health and read-only database connectivity checks, and verify matching Preview frontend/API URLs and CORS. Do not create business tables, run migrations, implement business features, or merge into main without my approval. Keep Production credentials separate. Update README.md, docs/DECISIONS.md, docs/OPEN_QUESTIONS.md, and docs/PROJECT_STATUS.md. Stop after Milestone 0 and report actual results and remaining blockers in Vietnamese."

## 15. Final Delivery Expectations

At the end of each task, provide:
- Summary of implemented behavior.
- Files created or modified.
- Commands executed.
- Tests, lint, type-check, and build results.
- Manual setup steps still required.
- Known limitations.
- Updated open questions, decisions, and project status.
- Hosted frontend/API URLs, smoke-test results, database connectivity and migration status where applicable.

Prioritize correctness, security, clear architecture, and a working incremental result over generating a large amount of code quickly.
