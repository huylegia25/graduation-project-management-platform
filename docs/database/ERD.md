# Database ERD (Milestone 1 catalog plus Milestone 2 S2-A authentication schema)

This document describes only what exists in `apps/api/prisma/schema.prisma` and the three migrations in
`apps/api/prisma/migrations`. The S2-A migration is verified on disposable embedded PostgreSQL only and is NOT
applied to Supabase Development or Production. Later milestones add more entities (see AGENTS.md section 10);
they are intentionally not drawn here.

Sources: [schema.prisma](../../apps/api/prisma/schema.prisma),
`20261214163500_create_workflow_component_definitions`, `20261215164500_secure_prisma_migrations_table`,
`20261216120000_create_authentication_tables`; verified by `npm run test:db` (D-008, D-012, D-014).

## Authentication entities (Milestone 2, S2-A, D-014)

```mermaid
erDiagram
    universities ||--o{ users : "university_id (RESTRICT)"
    users ||--o{ auth_session_families : "user_id (RESTRICT)"
    auth_session_families ||--o{ auth_refresh_tokens : "family_id (RESTRICT)"
    universities {
        uuid id PK
        varchar_64 code "UK, normalized"
        varchar_255 name
        boolean is_active "default true"
        timestamptz created_at
        timestamptz updated_at
    }
    users {
        uuid id PK
        uuid university_id FK "NULL only for PLATFORM_ADMIN"
        user_role role
        varchar_254 email "UK, normalized"
        varchar_255 full_name
        varchar_512 password_hash
        boolean is_active "default true"
        boolean must_change_password "default false"
        int session_version "monotonic, default 1"
        timestamptz password_changed_at "NULL"
        int failed_login_attempts "default 0"
        timestamptz first_failed_login_at "NULL"
        timestamptz locked_until "NULL"
        timestamptz last_login_at "NULL"
        timestamptz created_at
        timestamptz updated_at
    }
    auth_session_families {
        varchar_64 id PK "package familyId"
        uuid user_id FK
        varchar_64 session_id "UK, the sid claim"
        int session_version "user version at login"
        timestamptz created_at
        timestamptz expires_at "at most 7 days after created_at"
        timestamptz revoked_at "NULL, write-once"
        varchar_32 revoke_reason "NULL, write-once"
    }
    auth_refresh_tokens {
        varchar_64 id PK "SHA-256 base64url digest"
        varchar_64 family_id FK
        jsonb claims "NULL"
        timestamptz created_at
        timestamptz expires_at
        timestamptz used_at "NULL, write-once"
    }
```

Constraints, triggers, RLS and privileges are in the migration SQL (Prisma cannot express them):

- `user_role` enum: `PLATFORM_ADMIN`, `UNIVERSITY_ADMIN`, `LECTURER`, `STUDENT`.
- CHECK `users_role_university_check`: `(role = 'PLATFORM_ADMIN') = (university_id IS NULL)`.
- CHECK `users_email_normalized_check` (`email = lower(btrim(email))`, one `@`, no whitespace),
  `universities_code_format_check` (`^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$`), non-blank names, password hash length,
  `session_version >= 1`, `failed_login_attempts >= 0` and `> 0` requires `first_failed_login_at`.
- CHECK on families: id/session id format, `expires_at > created_at` and `<= created_at + 7 days`, revocation fields
  set together with a closed list of reasons. CHECK on tokens: id format, `claims` is an object, `expires_at > created_at`,
  `used_at >= created_at`.
- Indexes: `users(university_id, role)`, `users(university_id, is_active)`, `auth_session_families(user_id)`,
  `(expires_at)`, `auth_refresh_tokens(family_id)`, `(expires_at)`.
- Tokens have no `user_id` or family-expiry column: both are read through the family, so they cannot disagree.
- Triggers: monotonic `session_version` with a mandatory bump on credential, role, university or deactivation
  changes; university deactivation bumps its users; families are created only for an active user and university
  at the user's current version (user row locked `FOR SHARE`); family `revoked_at` and token `used_at` are
  write-once; a token cannot outlive its family.
- RLS enabled (not forced), no policies, and `REVOKE ALL` from PUBLIC, `anon`, `authenticated` and `service_role`
  on all four tables and the six trigger functions. The owner role (used by the backend) keeps full access.
- Session invalidation, the package contract mapping, and the S3 transactional requirements: D-014.

## Milestone 1 entity

`workflow_component_definitions` has no foreign keys and nothing references it yet, so the diagram has one entity.

```mermaid
erDiagram
    workflow_component_definitions {
        uuid id PK "default gen_random_uuid()"
        varchar_64 key "NOT NULL, UK(key, version)"
        int version "NOT NULL, UK(key, version)"
        varchar_128 display_name "NOT NULL"
        text description "NULL"
        jsonb settings_schema "NOT NULL"
        boolean is_active "NOT NULL, default false"
        timestamptz_3 created_at "NOT NULL, default CURRENT_TIMESTAMP"
        timestamptz_3 updated_at "NOT NULL (set by Prisma @updatedAt)"
    }
```

## `workflow_component_definitions`

Platform-level catalog of predefined workflow components (AGENTS.md section 5). It is global (not per university)
and holds no tenant data. `is_active` means "eligible for selection in new workflow configurations".

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | `uuid` (primary key) | no | `gen_random_uuid()` |
| `key` | `varchar(64)` | no | |
| `version` | `integer` | no | |
| `display_name` | `varchar(128)` | no | |
| `description` | `text` | yes | |
| `settings_schema` | `jsonb` | no | |
| `is_active` | `boolean` | no | `false` |
| `created_at` | `timestamptz(3)` | no | `CURRENT_TIMESTAMP` |
| `updated_at` | `timestamptz(3)` | no | none in SQL; Prisma sets it on write |

### Constraints and indexes (not all expressible in the diagram)

- Unique index `workflow_component_definitions_key_version_key` on `(key, version)`.
- Partial unique index `workflow_component_definitions_one_active_per_key_uidx`: at most one row per `key` with
  `is_active = true`.
- CHECK `..._version_positive_check`: `version >= 1`.
- CHECK `..._key_format_check`: `key ~ '^[A-Z][A-Z0-9_]*$'`.
- CHECK `..._settings_schema_object_check`: `jsonb_typeof(settings_schema) = 'object'`.
- The CHECKs, the partial index, the trigger, RLS and privileges exist only in migration SQL; the Prisma schema
  cannot express them.

### Immutability trigger

`workflow_component_definitions_block_immutable_update_trg` (BEFORE UPDATE OF `id`, `key`, `version`,
`settings_schema`, `created_at`) calls a function with a fixed `search_path` that raises SQLSTATE `23000` when any
of those columns would change. `display_name`, `description`, `is_active` and `updated_at` remain updatable. No
DELETE restriction is defined by the migrations.

### Row level security and privileges

- RLS is enabled (not forced) with no policies, so roles subject to RLS see no rows.
- `REVOKE ALL` from `anon` and `authenticated`. `service_role` (BYPASSRLS) keeps its Supabase default
  privileges, which is accepted in D-008. The owner role used by migrations and the backend keeps full access.
- The Supabase Data API is disabled for the Development project (OQ-015, owner-verified); the controls above are
  defense in depth.

### Seed data

Four definitions (`TOPIC_REGISTRATION`, `PROGRESS_REPORTING`, `FINAL_DOCUMENT_SUBMISSION`,
`PROJECT_COMPLETION`), version 1, active, inserted by the guarded, idempotent seed CLI (D-009). The seed runs only
manually against Supabase Development.

## `_prisma_migrations` (Prisma-managed metadata)

Created and maintained by Prisma Migrate to record applied migrations. It is technical metadata, not a business
entity, is not in `schema.prisma`, and must not be modified by hand. Migration 2 enables RLS on it and revokes all
privileges from `PUBLIC`, `anon`, `authenticated` and `service_role` when it exists (a no-op when it does not,
for example in a shadow database). Verified in both situations and with a real `prisma migrate deploy` (D-012).

## Milestone 3 addition: `academic_terms`

See the full ERD in [../reports/MILESTONE_3_EVIDENCE.md](../reports/MILESTONE_3_EVIDENCE.md#3-database). Migration `20261219120000_create_academic_terms` adds `academic_terms` (FK `university_id` RESTRICT, unique (`university_id`, `code`), CHECK `end_date > start_date`) and enum `term_status`; it is verified on disposable PostgreSQL only and not applied to Supabase.
## Milestone 4 addition: workflow configuration

```mermaid
erDiagram
  academic_terms ||--o{ workflow_configurations : has
  workflow_configurations ||--o{ workflow_configuration_components : contains
  workflow_component_definitions ||--o{ workflow_configuration_components : defines
  users ||--o{ workflow_configurations : created_or_published
```

## Milestone 5 addition: registrations, projects and snapshots

Full diagram and rules: [../reports/MILESTONE_5_EVIDENCE.md](../reports/MILESTONE_5_EVIDENCE.md#4-database-changes). Migration `20261221120000_create_projects_and_registrations` adds `projects`, `project_students`, `project_supervisors`, `project_workflow_snapshots`, `project_workflow_component_snapshots`, `registration_requests` and `registration_request_events`. It is applied to Supabase Development. The extension migration `20261222120000_group_registration_withdrawal_cancellation` adds `registration_members`, `project_students.is_active`, the project cancellation columns and the WITHDRAWN status (ERD in [evidence section 12.5](../reports/MILESTONE_5_EVIDENCE.md)); it is applied to Supabase Development (2026-12-19).

## Milestone 6 addition: progress reports and final documents

Diagram: [../reports/MILESTONE_6_EVIDENCE.md](../reports/MILESTONE_6_EVIDENCE.md#4-database-design). Migration `20261223120000_progress_reports_and_final_documents` adds `progress_reports`, `progress_report_versions`, `progress_report_reviews`, `project_documents`, `project_document_reviews` and the enums `submission_status`, `review_decision`, `document_file_type`. Not applied to any hosted database yet.

## Milestone 7 addition: evaluation and completion

Diagram: [Milestone 7 evidence](../reports/MILESTONE_7_EVIDENCE.md#4-database-design). Migration `20261224120000_project_evaluation_and_completion` adds `projects.completed_at` / `completed_by`, `project_evaluations`, `project_completion_confirmations` and `audit_logs`. Applied to Supabase Development.

## Milestone 8 addition — notifications

```mermaid
erDiagram
  users ||--o{ notifications : receives
  notifications {
    uuid id PK
    uuid university_id FK
    uuid recipient_id FK
    varchar subject
    varchar message
    timestamptz created_at
    timestamptz read_at
  }
```

Migration `20261225120000_create_notifications` uses a composite FK
`(recipient_id, university_id) → users(id, university_id)`. The index covers recipient-scoped
inbox ordering. See [Milestone 8 evidence](../reports/MILESTONE_8_EVIDENCE.md).
