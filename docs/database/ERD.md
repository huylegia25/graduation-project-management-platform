# Database ERD (implemented schema, Milestone 1)

This document describes only what exists in `apps/api/prisma/schema.prisma` and the two migrations in
`apps/api/prisma/migrations`. No other tables or relationships are implemented. Later milestones add more
entities (see AGENTS.md section 10); they are intentionally not drawn here.

Sources: [schema.prisma](../../apps/api/prisma/schema.prisma),
`20261214163500_create_workflow_component_definitions`, `20261215164500_secure_prisma_migrations_table`;
verified by `npm run test:db` (D-008, D-012).

## Entity diagram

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
