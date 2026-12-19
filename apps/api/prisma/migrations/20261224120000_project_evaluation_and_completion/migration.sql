-- Milestone 7: project evaluation, completion confirmations, completion metadata and audit log.
-- Additive: no earlier migration is touched. Made atomic explicitly.
BEGIN;

-- Completion evidence on projects (who completed the project and when).
ALTER TABLE "projects"
    ADD COLUMN "completed_at" TIMESTAMPTZ(3),
    ADD COLUMN "completed_by" UUID;
ALTER TABLE "projects" ADD CONSTRAINT "projects_completed_by_fkey"
    FOREIGN KEY ("completed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "projects"
    ADD CONSTRAINT "projects_completion_check" CHECK (
        ("completed_at" IS NULL) = ("completed_by" IS NULL)
        AND ("completed_at" IS NULL OR "status" = 'COMPLETED')
    );

-- A COMPLETED project is final: it cannot be reopened or cancelled and its completion record is write-once.
CREATE FUNCTION "public"."completed_project_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF OLD."status" = 'COMPLETED' THEN
        IF NEW."status" IS DISTINCT FROM OLD."status"
           OR NEW."completed_at" IS DISTINCT FROM OLD."completed_at"
           OR NEW."completed_by" IS DISTINCT FROM OLD."completed_by" THEN
            RAISE EXCEPTION 'projects: a COMPLETED project cannot be changed'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "projects_completed_guard_trg"
    BEFORE UPDATE ON "public"."projects"
    FOR EACH ROW EXECUTE FUNCTION "public"."completed_project_guard"();

-- Official evaluation: append-only versions, the highest version is current.
CREATE TABLE "project_evaluations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "defense_date" DATE NOT NULL,
    "result" VARCHAR(100) NOT NULL,
    "comments" TEXT,
    "recorded_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_evaluations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "project_evaluations_check" CHECK ("version_number" >= 1 AND length(btrim("result")) > 0)
);
CREATE UNIQUE INDEX "project_evaluations_project_id_version_number_key"
    ON "project_evaluations"("project_id", "version_number");
ALTER TABLE "project_evaluations" ADD CONSTRAINT "project_evaluations_project_fkey"
    FOREIGN KEY ("project_id", "university_id", "academic_term_id")
    REFERENCES "projects"("id", "university_id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "project_evaluations" ADD CONSTRAINT "project_evaluations_recorder_fkey"
    FOREIGN KEY ("recorded_by", "university_id")
    REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- One confirmation per member; the primary key prevents duplicates.
CREATE TABLE "project_completion_confirmations" (
    "project_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "role" "user_role" NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_completion_confirmations_pkey" PRIMARY KEY ("project_id", "user_id"),
    CONSTRAINT "project_completion_confirmations_role_check" CHECK ("role" IN ('STUDENT', 'LECTURER'))
);
ALTER TABLE "project_completion_confirmations" ADD CONSTRAINT "project_completion_confirmations_project_fkey"
    FOREIGN KEY ("project_id", "university_id", "academic_term_id")
    REFERENCES "projects"("id", "university_id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "project_completion_confirmations" ADD CONSTRAINT "project_completion_confirmations_user_fkey"
    FOREIGN KEY ("user_id", "university_id")
    REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "university_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "entity_type" VARCHAR(64) NOT NULL,
    "entity_id" UUID NOT NULL,
    "details" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs"("university_id", "entity_type", "entity_id", "created_at");
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_university_id_fkey"
    FOREIGN KEY ("university_id") REFERENCES "universities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_fkey"
    FOREIGN KEY ("actor_id", "university_id")
    REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- History is append-only (reuses append_only_guard from the Milestone 5 migration).
CREATE TRIGGER "project_evaluations_immutable_trg"
    BEFORE UPDATE OR DELETE ON "public"."project_evaluations"
    FOR EACH ROW EXECUTE FUNCTION "public"."append_only_guard"();
CREATE TRIGGER "project_completion_confirmations_immutable_trg"
    BEFORE UPDATE OR DELETE ON "public"."project_completion_confirmations"
    FOR EACH ROW EXECUTE FUNCTION "public"."append_only_guard"();
CREATE TRIGGER "audit_logs_immutable_trg"
    BEFORE UPDATE OR DELETE ON "public"."audit_logs"
    FOR EACH ROW EXECUTE FUNCTION "public"."append_only_guard"();

-- Same Data API defense as the other tables (D-014).
DO $$
DECLARE
    tbl text;
    api_role text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['project_evaluations', 'project_completion_confirmations', 'audit_logs'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);
        FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
            IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
                EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, api_role);
            END IF;
        END LOOP;
    END LOOP;

    EXECUTE 'REVOKE ALL ON FUNCTION public.completed_project_guard() FROM PUBLIC';
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
            EXECUTE format('REVOKE ALL ON FUNCTION public.completed_project_guard() FROM %I', api_role);
        END IF;
    END LOOP;
END
$$;

COMMIT;
