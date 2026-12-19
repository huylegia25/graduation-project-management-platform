-- Milestone 4: term-level workflow configuration (draft / published / superseded).
-- Adds objects only; one additive unique index on academic_terms supports a
-- tenant-consistent composite foreign key. Made atomic explicitly.
BEGIN;

-- CreateEnum
CREATE TYPE "public"."workflow_configuration_status" AS ENUM ('DRAFT', 'PUBLISHED', 'SUPERSEDED');

-- Lets workflow_configurations prove that its university_id equals the term's.
CREATE UNIQUE INDEX "academic_terms_id_university_id_key" ON "academic_terms"("id", "university_id");

-- CreateTable
CREATE TABLE "workflow_configurations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "workflow_configuration_status" NOT NULL DEFAULT 'DRAFT',
    "created_by" UUID NOT NULL,
    "published_by" UUID,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workflow_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_configuration_components" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "configuration_id" UUID NOT NULL,
    "component_key" VARCHAR(64) NOT NULL,
    "definition_version" INTEGER NOT NULL,
    "is_enabled" BOOLEAN NOT NULL,
    "settings" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workflow_configuration_components_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "workflow_configurations_academic_term_id_version_key" ON "workflow_configurations"("academic_term_id", "version");

-- CreateIndex
CREATE INDEX "workflow_configurations_university_id_status_idx" ON "workflow_configurations"("university_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "wf_config_components_config_key_key" ON "workflow_configuration_components"("configuration_id", "component_key");

-- CreateIndex
CREATE INDEX "wf_config_components_definition_idx" ON "workflow_configuration_components"("component_key", "definition_version");

-- AddForeignKey
ALTER TABLE "workflow_configurations" ADD CONSTRAINT "workflow_configurations_academic_term_id_university_id_fkey" FOREIGN KEY ("academic_term_id", "university_id") REFERENCES "academic_terms"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "workflow_configurations" ADD CONSTRAINT "workflow_configurations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "workflow_configurations" ADD CONSTRAINT "workflow_configurations_published_by_fkey" FOREIGN KEY ("published_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "workflow_configuration_components" ADD CONSTRAINT "workflow_configuration_components_configuration_id_fkey" FOREIGN KEY ("configuration_id") REFERENCES "workflow_configurations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "workflow_configuration_components" ADD CONSTRAINT "workflow_configuration_components_definition_fkey" FOREIGN KEY ("component_key", "definition_version") REFERENCES "workflow_component_definitions"("key", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Custom SQL below: not expressible in schema.prisma.
ALTER TABLE "public"."workflow_configurations"
    ADD CONSTRAINT "workflow_configurations_version_check" CHECK ("version" >= 1),
    ADD CONSTRAINT "workflow_configurations_publication_check"
        CHECK (("status" = 'DRAFT') = ("published_at" IS NULL)
               AND ("published_at" IS NULL) = ("published_by" IS NULL));

-- At most one draft and one published configuration per term.
CREATE UNIQUE INDEX "workflow_configurations_one_draft_per_term"
    ON "public"."workflow_configurations" ("academic_term_id") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "workflow_configurations_one_published_per_term"
    ON "public"."workflow_configurations" ("academic_term_id") WHERE "status" = 'PUBLISHED';

ALTER TABLE "public"."workflow_configuration_components"
    ADD CONSTRAINT "workflow_configuration_components_settings_object_check"
        CHECK ("settings" IS NULL OR jsonb_typeof("settings") = 'object'),
    ADD CONSTRAINT "workflow_configuration_components_enabled_settings_check"
        CHECK ("is_enabled" = false OR "settings" IS NOT NULL);

-- Configuration rules: creator and publisher belong to the same university, identity
-- columns never change, status only moves DRAFT -> PUBLISHED -> SUPERSEDED, and a
-- published or superseded configuration is never edited or deleted.
CREATE FUNCTION "public"."workflow_configurations_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD."status" <> 'DRAFT' THEN
            RAISE EXCEPTION 'workflow_configurations: only a draft can be deleted'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN OLD;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM "public"."users" u
         WHERE u."id" = NEW."created_by" AND u."university_id" = NEW."university_id"
    ) OR (NEW."published_by" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "public"."users" u
         WHERE u."id" = NEW."published_by" AND u."university_id" = NEW."university_id"
    )) THEN
        RAISE EXCEPTION 'workflow_configurations: created_by and published_by must belong to the configuration university'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'DRAFT' THEN
            RAISE EXCEPTION 'workflow_configurations: a configuration starts as a draft'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW."id" IS DISTINCT FROM OLD."id"
        OR NEW."university_id" IS DISTINCT FROM OLD."university_id"
        OR NEW."academic_term_id" IS DISTINCT FROM OLD."academic_term_id"
        OR NEW."version" IS DISTINCT FROM OLD."version"
        OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
        OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
    THEN
        RAISE EXCEPTION 'workflow_configurations: identity columns are immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF OLD."status" = 'DRAFT' AND NEW."status" IN ('DRAFT', 'PUBLISHED') THEN
        RETURN NEW;
    ELSIF OLD."status" = 'PUBLISHED' AND NEW."status" = 'SUPERSEDED'
        AND NEW."published_by" IS NOT DISTINCT FROM OLD."published_by"
        AND NEW."published_at" IS NOT DISTINCT FROM OLD."published_at"
    THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'workflow_configurations: invalid status transition or edit of a published configuration'
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "workflow_configurations_guard_trg"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."workflow_configurations"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."workflow_configurations_guard"();

-- Components can only be written while the parent is a draft, and only for a
-- catalog definition that is still active (inactive versions are not selectable).
CREATE FUNCTION "public"."workflow_configuration_components_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    parent_status "public"."workflow_configuration_status";
    parent_id uuid;
BEGIN
    parent_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."configuration_id" ELSE NEW."configuration_id" END;

    SELECT c."status" INTO parent_status
      FROM "public"."workflow_configurations" c
     WHERE c."id" = parent_id
       FOR SHARE;

    IF parent_status IS DISTINCT FROM 'DRAFT' THEN
        RAISE EXCEPTION 'workflow_configuration_components: a published configuration is immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND (
        NEW."configuration_id" IS DISTINCT FROM OLD."configuration_id"
        OR NEW."component_key" IS DISTINCT FROM OLD."component_key"
        OR NEW."definition_version" IS DISTINCT FROM OLD."definition_version"
    ) THEN
        RAISE EXCEPTION 'workflow_configuration_components: identity columns are immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF TG_OP = 'INSERT' AND NOT EXISTS (
        SELECT 1 FROM "public"."workflow_component_definitions" d
         WHERE d."key" = NEW."component_key"
           AND d."version" = NEW."definition_version"
           AND d."is_active"
    ) THEN
        RAISE EXCEPTION 'workflow_configuration_components: the component definition is not active'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "workflow_configuration_components_guard_trg"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."workflow_configuration_components"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."workflow_configuration_components_guard"();

-- Same Data API defense as the other tables (D-014).
ALTER TABLE "public"."workflow_configurations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."workflow_configuration_components" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "public"."workflow_configurations" FROM PUBLIC;
REVOKE ALL ON TABLE "public"."workflow_configuration_components" FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."workflow_configurations_guard"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."workflow_configuration_components_guard"() FROM PUBLIC;

DO $$
DECLARE
    api_role text;
BEGIN
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.workflow_configurations FROM %I', api_role);
            EXECUTE format('REVOKE ALL ON TABLE public.workflow_configuration_components FROM %I', api_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.workflow_configurations_guard() FROM %I', api_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.workflow_configuration_components_guard() FROM %I', api_role);
        END IF;
    END LOOP;
END
$$;

COMMIT;
