# Milestone 4 technical evidence: Workflow component catalog and term configuration

Branch `feature/milestone-4-workflow-configuration`. Status: implemented locally; hosted migration, push and PR pending owner approval.

## 1. Implemented functional requirements

- Read the predefined workflow component catalog (definitions are seeded by the development team; admins cannot change them).
- Per academic term: save a **draft** configuration (enable/disable components and set their supported settings).
- Server-side validation of settings against each definition's JSON Schema (400 with field paths only).
- **Publish** a draft; the previously published version becomes SUPERSEDED. Editing a published configuration means a new draft (version + 1).
- Snapshot-source preview: the settings a new project of the term would copy.
- Creator/publisher and timestamps recorded (`created_by`, `published_by`, `published_at`).

Not in scope (Milestone 5+): `projects` and `project_workflow_snapshots`, registration, activities, audit_logs.

## 2. Actors and use cases

Actor: UNIVERSITY_ADMIN (own university only). Other roles: 403; unauthenticated: 401; foreign-university terms: 404.

UC-1 view catalog; UC-2 view a term's configuration; UC-3 save draft; UC-4 publish; UC-5 preview snapshot source.

## 3. Business rules

1. Only active catalog definitions can be enabled; each configured component is pinned to a definition version.
2. Enabled components require settings valid per schema; disabled components store NULL settings; components not sent are treated as absent.
3. At most one DRAFT and one PUBLISHED configuration per term; versions increase per term.
4. Published/superseded configurations are immutable; only drafts can be deleted or have components written (DB triggers).
5. Closed terms cannot be configured (409, provisional).
6. University scope comes from the authenticated principal, never from the request; DB enforces term and university consistency (composite FK).

## 4. Database changes

Migration `20261220120000_create_workflow_configurations`: enum `workflow_configuration_status`; tables `workflow_configurations`, `workflow_configuration_components`; unique `academic_terms(id, university_id)`; partial unique indexes; CHECKs; guard triggers; RLS enabled and privileges revoked (as earlier migrations).

```mermaid
erDiagram
  academic_terms ||--o{ workflow_configurations : has
  workflow_configurations ||--o{ workflow_configuration_components : contains
  workflow_component_definitions ||--o{ workflow_configuration_components : "key+version"
  users ||--o{ workflow_configurations : "created_by / published_by"
  workflow_configurations {
    uuid id PK
    uuid academic_term_id FK
    uuid university_id FK
    int version
    enum status
    uuid created_by FK
    uuid published_by FK
    timestamptz published_at
  }
  workflow_configuration_components {
    uuid id PK
    uuid configuration_id FK
    string component_key
    int definition_version
    bool is_enabled
    jsonb settings
  }
```

## 5. Diagrams

```mermaid
sequenceDiagram
  actor A as University Admin
  participant W as Web
  participant API as NestJS API
  participant DB as PostgreSQL
  A->>W: Edit settings, Save draft
  W->>API: PUT /admin/terms/:id/workflow/draft
  API->>API: tenant scope, term not CLOSED, validate settings
  API->>DB: transaction: create/replace draft + components
  A->>W: Publish (confirm)
  W->>API: POST /admin/terms/:id/workflow/draft/publish
  API->>DB: transaction: supersede PUBLISHED, publish DRAFT
  API-->>W: published configuration
```

```mermaid
flowchart TD
  S([Open term workflow]) --> L{Term closed?}
  L -- yes --> R[Read-only, 409 on write]
  L -- no --> E[Edit components and settings]
  E --> V{Valid?}
  V -- no --> E
  V -- yes --> D[Save draft]
  D --> P{Publish?}
  P -- no --> E
  P -- yes --> U[Previous PUBLISHED -> SUPERSEDED; draft -> PUBLISHED]
```

## 6. API summary (prefix `/api/v1`, UNIVERSITY_ADMIN only)

| Method | Path | Purpose |
|---|---|---|
| GET | `/admin/workflow/catalog` | Active catalog definitions |
| GET | `/admin/terms/:termId/workflow` | Draft and published configuration |
| PUT | `/admin/terms/:termId/workflow/draft` | Create/replace draft |
| POST | `/admin/terms/:termId/workflow/draft/publish` | Publish draft (200) |
| GET | `/admin/terms/:termId/workflow/snapshot-preview` | Published settings (404 if none) |

## 7. Frontend pages

- `/university/terms` (existing) now has a "Workflow" button per term.
- `/university/terms/:termId/workflow`: schema-driven settings form, published summary, Save draft, Publish with confirmation; loading, error and closed-term states.

## 8. Tests (actually run locally)

| Suite | Result |
|---|---|
| API unit (vitest) | 166 passed (163 + 3 new validator tests) |
| API e2e | 23 passed |
| Database integration (embedded PostgreSQL) | 165 passed (152 + 13 new in `workflow.db-spec.ts`) |
| Web (vitest) | 125 passed (122 + 3 new) |
| Lint (oxlint API, eslint web), web `tsc -b` | clean |

New database tests cover: catalog, roles/401/403, validation failures, draft/publish/versioning/supersede, closed term, tenant isolation, and constraints/triggers. Browser smoke test and schema drift check: see section 11.

## 9. Screenshot checklist (owner, priority order)

1. `m4-01-terms-workflow-button.png` — `/university/terms`
2. `m4-02-workflow-draft-form.png` — `/university/terms/:termId/workflow` (components enabled, settings filled)
3. `m4-03-workflow-validation-error.png` — same route, invalid value
4. `m4-04-workflow-published.png` — same route after Publish (version 1 published)
5. `m4-05-workflow-new-version.png` — same route, new draft version 2 beside published v1
6. `m4-06-swagger-workflow.png` — `/api/docs` (workflow endpoints)
7. Optional: `m4-07-closed-term-readonly.png` — workflow page of a CLOSED term

## 10. Known limitations

- Migration not applied to Supabase Development or Production; Production remains Option A.
- Snapshot tables deferred to Milestone 5; only a preview exists.
- No audit_logs yet (Milestone 7); creator/publisher columns serve as trail.
- Open policy questions OQ-M4-1..3 in `docs/OPEN_QUESTIONS.md`.
- Migration SQL hand-written; no `prisma migrate diff` drift check was run.

## 11. Verification and Development migration (actual results)

- Browser smoke test (local disposable PostgreSQL, synthetic data): University Admin created a term, opened its Workflow page, saw the 4-component catalog, enabled components, an invalid value (due day 9) was rejected (At most 7), saved draft v1, published v1, created draft v2 prefilled from the published settings, published v2 (v1 superseded) and the snapshot preview returned version 2 with the expected settings. A defect (blank new draft after publish) was fixed.
- Drift check: 5 migrations replayed on disposable PostgreSQL; `prisma migrate diff` to `schema.prisma` empty. SQL-only triggers, CHECKs, partial indexes and RLS are intentional.
- Supabase Development (project `bmyr...dsbp`): one pending migration applied with `prisma migrate deploy`; `migrate status` up to date; diff empty. Production unchanged.
- Owner decisions: see D-022 and OQ-M4-1..3 (Milestone 5 will block project creation without a published configuration and pin the version at registration).
