-- Prisma Migrate does not wrap PostgreSQL migrations in a transaction, so the
-- whole migration is made atomic explicitly. All statements below are
-- transaction-safe (no CONCURRENTLY, no ALTER TYPE ... ADD VALUE, no VACUUM).
BEGIN;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "workflow_component_definitions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL,
    "display_name" VARCHAR(128) NOT NULL,
    "description" TEXT,
    "settings_schema" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workflow_component_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "workflow_component_definitions_key_version_key" ON "workflow_component_definitions"("key", "version");

-- Custom SQL below: not expressible in schema.prisma.

-- Data integrity checks.
ALTER TABLE "public"."workflow_component_definitions"
    ADD CONSTRAINT "workflow_component_definitions_version_positive_check"
        CHECK ("version" >= 1),
    ADD CONSTRAINT "workflow_component_definitions_key_format_check"
        CHECK ("key" ~ '^[A-Z][A-Z0-9_]*$'),
    ADD CONSTRAINT "workflow_component_definitions_settings_schema_object_check"
        CHECK (jsonb_typeof("settings_schema") = 'object');

-- At most one version per component key is eligible for new configurations.
CREATE UNIQUE INDEX "workflow_component_definitions_one_active_per_key_uidx"
    ON "public"."workflow_component_definitions" ("key")
    WHERE "is_active";

-- Published definitions must never change in place. Only display_name,
-- description, is_active, and updated_at may be updated; incompatible changes
-- require a new, separately reviewed version row.
CREATE FUNCTION "public"."workflow_component_definitions_block_immutable_update"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
        OR NEW."key" IS DISTINCT FROM OLD."key"
        OR NEW."version" IS DISTINCT FROM OLD."version"
        OR NEW."settings_schema" IS DISTINCT FROM OLD."settings_schema"
        OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
    THEN
        RAISE EXCEPTION 'workflow_component_definitions: id, key, version, settings_schema, and created_at are immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "workflow_component_definitions_block_immutable_update_trg"
    BEFORE UPDATE OF "id", "key", "version", "settings_schema", "created_at"
    ON "public"."workflow_component_definitions"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."workflow_component_definitions_block_immutable_update"();

-- Defense in depth for Supabase's Data API: RLS enabled with no policies (deny
-- all) and no table privileges for the API roles. The backend connects as a
-- privileged role, so this does not replace backend authorization. FORCE ROW
-- LEVEL SECURITY is intentionally not used.
ALTER TABLE "public"."workflow_component_definitions" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."workflow_component_definitions" FROM "anon", "authenticated";

COMMIT;
