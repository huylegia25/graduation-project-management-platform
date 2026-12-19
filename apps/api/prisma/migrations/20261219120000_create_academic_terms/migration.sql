-- Milestone 3: academic terms. Adds objects only; nothing earlier is changed.
-- The migration is made atomic explicitly (Prisma does not wrap it in a transaction).
BEGIN;

-- CreateEnum
CREATE TYPE "public"."term_status" AS ENUM ('PLANNED', 'ACTIVE', 'CLOSED');

-- CreateTable
CREATE TABLE "academic_terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "university_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "term_status" NOT NULL DEFAULT 'PLANNED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "academic_terms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "academic_terms_university_id_code_key" ON "academic_terms"("university_id", "code");

-- CreateIndex
CREATE INDEX "academic_terms_university_id_status_idx" ON "academic_terms"("university_id", "status");

-- AddForeignKey
ALTER TABLE "academic_terms" ADD CONSTRAINT "academic_terms_university_id_fkey" FOREIGN KEY ("university_id") REFERENCES "universities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Custom SQL below: not expressible in schema.prisma.
ALTER TABLE "public"."academic_terms"
    ADD CONSTRAINT "academic_terms_code_format_check"
        CHECK ("code" ~ '^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$'),
    ADD CONSTRAINT "academic_terms_name_not_blank_check"
        CHECK (btrim("name") <> '' AND "name" = btrim("name")),
    ADD CONSTRAINT "academic_terms_date_order_check"
        CHECK ("end_date" > "start_date");

-- A term never moves to another university.
CREATE FUNCTION "public"."academic_terms_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
        OR NEW."university_id" IS DISTINCT FROM OLD."university_id"
        OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
    THEN
        RAISE EXCEPTION 'academic_terms: id, university_id and created_at are immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "academic_terms_guard_update_trg"
    BEFORE UPDATE ON "public"."academic_terms"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."academic_terms_guard_update"();

-- Same Data API defense as the authentication tables (D-014).
ALTER TABLE "public"."academic_terms" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "public"."academic_terms" FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."academic_terms_guard_update"() FROM PUBLIC;

DO $$
DECLARE
    api_role text;
BEGIN
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.academic_terms FROM %I', api_role);
            EXECUTE format('REVOKE ALL ON FUNCTION public.academic_terms_guard_update() FROM %I', api_role);
        END IF;
    END LOOP;
END
$$;

COMMIT;
