-- Milestone 5: projects, memberships, project workflow snapshots, topic registration.
-- Adds objects only (plus two additive unique indexes that support tenant-consistent
-- composite foreign keys). Made atomic explicitly.
BEGIN;

-- CreateEnum
CREATE TYPE "public"."project_status" AS ENUM ('IN_PROGRESS', 'UNDER_REVIEW', 'COMPLETED', 'CANCELLED');
CREATE TYPE "public"."project_source" AS ENUM ('ONLINE_REGISTRATION', 'ADMIN_CREATED');
CREATE TYPE "public"."registration_status" AS ENUM ('PENDING', 'REVISION_REQUESTED', 'APPROVED', 'REJECTED');
CREATE TYPE "public"."registration_event_type" AS ENUM ('SUBMITTED', 'REVISION_REQUESTED', 'RESUBMITTED', 'APPROVED', 'REJECTED');

-- Support tenant-consistent composite foreign keys.
CREATE UNIQUE INDEX "users_id_university_id_key" ON "users"("id", "university_id");
CREATE UNIQUE INDEX "workflow_configurations_id_academic_term_id_key" ON "workflow_configurations"("id", "academic_term_id");

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "status" "project_status" NOT NULL DEFAULT 'IN_PROGRESS',
    "source" "project_source" NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_students" (
    "project_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_students_pkey" PRIMARY KEY ("project_id", "student_id")
);

-- CreateTable
CREATE TABLE "project_supervisors" (
    "project_id" UUID NOT NULL,
    "lecturer_id" UUID NOT NULL,
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_supervisors_pkey" PRIMARY KEY ("project_id", "lecturer_id")
);

-- CreateTable
CREATE TABLE "project_workflow_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "source_configuration_id" UUID NOT NULL,
    "configuration_version" INTEGER NOT NULL,
    "configuration_published_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_workflow_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_workflow_component_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "snapshot_id" UUID NOT NULL,
    "component_key" VARCHAR(64) NOT NULL,
    "definition_version" INTEGER NOT NULL,
    "is_enabled" BOOLEAN NOT NULL,
    "settings" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_workflow_component_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registration_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "preferred_lecturer_id" UUID,
    "workflow_configuration_id" UUID NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT NOT NULL,
    "status" "registration_status" NOT NULL DEFAULT 'PENDING',
    "project_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "registration_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registration_request_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "request_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "event_type" "registration_event_type" NOT NULL,
    "comment" TEXT,
    "title" VARCHAR(255),
    "description" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registration_request_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "projects_id_university_id_academic_term_id_key" ON "projects"("id", "university_id", "academic_term_id");
CREATE INDEX "projects_university_id_academic_term_id_status_idx" ON "projects"("university_id", "academic_term_id", "status");
CREATE UNIQUE INDEX "project_students_student_id_academic_term_id_key" ON "project_students"("student_id", "academic_term_id");
CREATE INDEX "project_supervisors_lecturer_id_idx" ON "project_supervisors"("lecturer_id");
CREATE UNIQUE INDEX "project_workflow_snapshots_project_id_key" ON "project_workflow_snapshots"("project_id");
CREATE INDEX "project_workflow_snapshots_source_configuration_id_idx" ON "project_workflow_snapshots"("source_configuration_id");
CREATE UNIQUE INDEX "project_wf_component_snapshots_snapshot_key_key" ON "project_workflow_component_snapshots"("snapshot_id", "component_key");
CREATE INDEX "project_wf_component_snapshots_definition_idx" ON "project_workflow_component_snapshots"("component_key", "definition_version");
CREATE UNIQUE INDEX "registration_requests_project_id_key" ON "registration_requests"("project_id");
CREATE INDEX "registration_requests_university_id_academic_term_id_status_idx" ON "registration_requests"("university_id", "academic_term_id", "status");
CREATE INDEX "registration_requests_preferred_lecturer_id_status_idx" ON "registration_requests"("preferred_lecturer_id", "status");
CREATE INDEX "registration_requests_student_id_idx" ON "registration_requests"("student_id");
CREATE INDEX "registration_requests_workflow_configuration_id_idx" ON "registration_requests"("workflow_configuration_id");
CREATE INDEX "registration_request_events_request_id_created_at_idx" ON "registration_request_events"("request_id", "created_at");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_academic_term_id_university_id_fkey" FOREIGN KEY ("academic_term_id", "university_id") REFERENCES "academic_terms"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "project_students" ADD CONSTRAINT "project_students_project_fkey" FOREIGN KEY ("project_id", "university_id", "academic_term_id") REFERENCES "projects"("id", "university_id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "project_students" ADD CONSTRAINT "project_students_student_id_university_id_fkey" FOREIGN KEY ("student_id", "university_id") REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "project_supervisors" ADD CONSTRAINT "project_supervisors_project_fkey" FOREIGN KEY ("project_id", "university_id", "academic_term_id") REFERENCES "projects"("id", "university_id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "project_supervisors" ADD CONSTRAINT "project_supervisors_lecturer_id_university_id_fkey" FOREIGN KEY ("lecturer_id", "university_id") REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "project_workflow_snapshots" ADD CONSTRAINT "project_workflow_snapshots_project_fkey" FOREIGN KEY ("project_id", "university_id", "academic_term_id") REFERENCES "projects"("id", "university_id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "project_workflow_snapshots" ADD CONSTRAINT "project_workflow_snapshots_source_fkey" FOREIGN KEY ("source_configuration_id", "academic_term_id") REFERENCES "workflow_configurations"("id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "project_workflow_component_snapshots" ADD CONSTRAINT "project_workflow_component_snapshots_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "project_workflow_snapshots"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "project_workflow_component_snapshots" ADD CONSTRAINT "project_wf_component_snapshots_definition_fkey" FOREIGN KEY ("component_key", "definition_version") REFERENCES "workflow_component_definitions"("key", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "registration_requests" ADD CONSTRAINT "registration_requests_academic_term_id_university_id_fkey" FOREIGN KEY ("academic_term_id", "university_id") REFERENCES "academic_terms"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "registration_requests" ADD CONSTRAINT "registration_requests_student_id_university_id_fkey" FOREIGN KEY ("student_id", "university_id") REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "registration_requests" ADD CONSTRAINT "registration_requests_preferred_lecturer_fkey" FOREIGN KEY ("preferred_lecturer_id", "university_id") REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "registration_requests" ADD CONSTRAINT "registration_requests_configuration_fkey" FOREIGN KEY ("workflow_configuration_id", "academic_term_id") REFERENCES "workflow_configurations"("id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "registration_requests" ADD CONSTRAINT "registration_requests_project_fkey" FOREIGN KEY ("project_id", "university_id", "academic_term_id") REFERENCES "projects"("id", "university_id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "registration_request_events" ADD CONSTRAINT "registration_request_events_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "registration_requests"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "registration_request_events" ADD CONSTRAINT "registration_request_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Custom SQL below: not expressible in schema.prisma.
ALTER TABLE "public"."projects"
    ADD CONSTRAINT "projects_title_check" CHECK (length(btrim("title")) > 0);

ALTER TABLE "public"."project_workflow_snapshots"
    ADD CONSTRAINT "project_workflow_snapshots_version_check" CHECK ("configuration_version" >= 1);

ALTER TABLE "public"."project_workflow_component_snapshots"
    ADD CONSTRAINT "project_wf_component_snapshots_settings_object_check"
        CHECK ("settings" IS NULL OR jsonb_typeof("settings") = 'object'),
    ADD CONSTRAINT "project_wf_component_snapshots_enabled_settings_check"
        CHECK ("is_enabled" = false OR "settings" IS NOT NULL);

ALTER TABLE "public"."registration_requests"
    ADD CONSTRAINT "registration_requests_title_check" CHECK (length(btrim("title")) > 0),
    ADD CONSTRAINT "registration_requests_project_check"
        CHECK (("status" = 'APPROVED') = ("project_id" IS NOT NULL));

-- A student has at most one open request per term.
CREATE UNIQUE INDEX "registration_requests_one_open_per_student_term"
    ON "public"."registration_requests" ("student_id", "academic_term_id")
    WHERE "status" IN ('PENDING', 'REVISION_REQUESTED');

-- Role of a referenced user (the composite foreign keys already prove the university).
CREATE FUNCTION "public"."assert_user_role"(p_user uuid, p_role "public"."user_role", p_what text)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_user IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "public"."users" u WHERE u."id" = p_user AND u."role" = p_role
    ) THEN
        RAISE EXCEPTION '%: the user must have role %', p_what, p_role
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
END;
$$;

CREATE FUNCTION "public"."project_members_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION '%: membership rows are insert-only in this milestone', TG_TABLE_NAME
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF TG_TABLE_NAME = 'project_students' THEN
        PERFORM "public"."assert_user_role"(NEW."student_id", 'STUDENT', TG_TABLE_NAME);
    ELSE
        PERFORM "public"."assert_user_role"(NEW."lecturer_id", 'LECTURER', TG_TABLE_NAME);
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "project_students_guard_trg"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."project_students"
    FOR EACH ROW EXECUTE FUNCTION "public"."project_members_guard"();
CREATE TRIGGER "project_supervisors_guard_trg"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."project_supervisors"
    FOR EACH ROW EXECUTE FUNCTION "public"."project_members_guard"();

-- Registration rules: roles, pinned configuration, identity columns and the status machine.
CREATE FUNCTION "public"."registration_requests_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'registration_requests: requests are never deleted'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    PERFORM "public"."assert_user_role"(NEW."student_id", 'STUDENT', 'registration_requests.student_id');
    PERFORM "public"."assert_user_role"(NEW."preferred_lecturer_id", 'LECTURER', 'registration_requests.preferred_lecturer_id');

    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'PENDING' OR NOT EXISTS (
            SELECT 1 FROM "public"."workflow_configurations" c
             WHERE c."id" = NEW."workflow_configuration_id" AND c."status" IN ('PUBLISHED', 'SUPERSEDED')
        ) THEN
            RAISE EXCEPTION 'registration_requests: a request starts PENDING and pins a published configuration'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW."id" IS DISTINCT FROM OLD."id"
        OR NEW."university_id" IS DISTINCT FROM OLD."university_id"
        OR NEW."academic_term_id" IS DISTINCT FROM OLD."academic_term_id"
        OR NEW."student_id" IS DISTINCT FROM OLD."student_id"
        OR NEW."workflow_configuration_id" IS DISTINCT FROM OLD."workflow_configuration_id"
        OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
    THEN
        RAISE EXCEPTION 'registration_requests: identity and the pinned configuration are immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF (OLD."status" = 'PENDING' AND NEW."status" IN ('PENDING', 'REVISION_REQUESTED', 'APPROVED', 'REJECTED'))
        OR (OLD."status" = 'REVISION_REQUESTED' AND NEW."status" IN ('REVISION_REQUESTED', 'PENDING'))
    THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'registration_requests: invalid status transition or edit of a closed request'
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "registration_requests_guard_trg"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."registration_requests"
    FOR EACH ROW EXECUTE FUNCTION "public"."registration_requests_guard"();

-- History and snapshots are append-only.
CREATE FUNCTION "public"."append_only_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION '%: rows are immutable', TG_TABLE_NAME
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER "registration_request_events_immutable_trg"
    BEFORE UPDATE OR DELETE ON "public"."registration_request_events"
    FOR EACH ROW EXECUTE FUNCTION "public"."append_only_guard"();
CREATE TRIGGER "project_workflow_snapshots_immutable_trg"
    BEFORE UPDATE OR DELETE ON "public"."project_workflow_snapshots"
    FOR EACH ROW EXECUTE FUNCTION "public"."append_only_guard"();
CREATE TRIGGER "project_wf_component_snapshots_immutable_trg"
    BEFORE UPDATE OR DELETE ON "public"."project_workflow_component_snapshots"
    FOR EACH ROW EXECUTE FUNCTION "public"."append_only_guard"();

-- A snapshot copies a configuration that was published (it may be superseded since).
CREATE FUNCTION "public"."project_workflow_snapshots_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "public"."workflow_configurations" c
         WHERE c."id" = NEW."source_configuration_id"
           AND c."status" IN ('PUBLISHED', 'SUPERSEDED')
           AND c."version" = NEW."configuration_version"
           AND c."published_at" = NEW."configuration_published_at"
    ) THEN
        RAISE EXCEPTION 'project_workflow_snapshots: the source must be a published configuration with the recorded version'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "project_workflow_snapshots_guard_trg"
    BEFORE INSERT ON "public"."project_workflow_snapshots"
    FOR EACH ROW EXECUTE FUNCTION "public"."project_workflow_snapshots_guard"();

-- Every snapshot component must equal the source configuration's component row.
CREATE FUNCTION "public"."project_wf_component_snapshots_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM "public"."project_workflow_snapshots" s
          JOIN "public"."workflow_configuration_components" cc
            ON cc."configuration_id" = s."source_configuration_id"
         WHERE s."id" = NEW."snapshot_id"
           AND cc."component_key" = NEW."component_key"
           AND cc."definition_version" = NEW."definition_version"
           AND cc."is_enabled" = NEW."is_enabled"
           AND cc."settings" IS NOT DISTINCT FROM NEW."settings"
    ) THEN
        RAISE EXCEPTION 'project_workflow_component_snapshots: the component must equal the source configuration component'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "project_wf_component_snapshots_guard_trg"
    BEFORE INSERT ON "public"."project_workflow_component_snapshots"
    FOR EACH ROW EXECUTE FUNCTION "public"."project_wf_component_snapshots_guard"();

-- Same Data API defense as the other tables (D-014).
DO $$
DECLARE
    tbl text;
    fn text;
    api_role text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'projects', 'project_students', 'project_supervisors', 'project_workflow_snapshots',
        'project_workflow_component_snapshots', 'registration_requests', 'registration_request_events'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);
        FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
            IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
                EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, api_role);
            END IF;
        END LOOP;
    END LOOP;

    FOREACH fn IN ARRAY ARRAY[
        'assert_user_role(uuid, public.user_role, text)', 'project_members_guard()',
        'registration_requests_guard()', 'append_only_guard()',
        'project_workflow_snapshots_guard()', 'project_wf_component_snapshots_guard()'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
        FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
            IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
                EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', fn, api_role);
            END IF;
        END LOOP;
    END LOOP;
END
$$;

COMMIT;
