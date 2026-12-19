-- Milestone 5 extension: group registration (members + confirmation), registration
-- withdrawal, approved-project cancellation and the completed-project eligibility guard.
-- Additive: the applied 20261221120000 migration is untouched. Made atomic explicitly.
BEGIN;

-- Registration lifecycle additions (the new values are not used inside this transaction).
ALTER TYPE "public"."registration_status" ADD VALUE 'WITHDRAWN';
ALTER TYPE "public"."registration_event_type" ADD VALUE 'WITHDRAWN';
CREATE TYPE "public"."registration_member_status" AS ENUM ('PENDING', 'CONFIRMED', 'DECLINED');

-- Cancellation evidence on projects.
ALTER TABLE "projects"
    ADD COLUMN "cancelled_at" TIMESTAMPTZ(3),
    ADD COLUMN "cancelled_by" UUID,
    ADD COLUMN "cancellation_reason" TEXT;
ALTER TABLE "projects" ADD CONSTRAINT "projects_cancelled_by_fkey"
    FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "projects"
    ADD CONSTRAINT "projects_cancellation_check" CHECK (
        ("status" = 'CANCELLED'
            AND "cancelled_at" IS NOT NULL
            AND "cancelled_by" IS NOT NULL
            AND length(btrim("cancellation_reason")) > 0)
        OR ("status" <> 'CANCELLED'
            AND "cancelled_at" IS NULL
            AND "cancelled_by" IS NULL
            AND "cancellation_reason" IS NULL)
    );

-- Membership rows stay as history; only active rows compete for a term.
ALTER TABLE "project_students" ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;
DROP INDEX "project_students_student_id_academic_term_id_key";
CREATE UNIQUE INDEX "project_students_active_student_term_key"
    ON "project_students" ("student_id", "academic_term_id") WHERE "is_active";
CREATE INDEX "project_students_student_id_academic_term_id_idx"
    ON "project_students"("student_id", "academic_term_id");

-- Support the tenant-consistent composite foreign key of registration members.
CREATE UNIQUE INDEX "registration_requests_id_university_id_academic_term_id_key"
    ON "registration_requests"("id", "university_id", "academic_term_id");

CREATE TABLE "registration_members" (
    "request_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "status" "registration_member_status" NOT NULL DEFAULT 'PENDING',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "responded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registration_members_pkey" PRIMARY KEY ("request_id", "student_id")
);
CREATE INDEX "registration_members_student_id_idx" ON "registration_members"("student_id");
ALTER TABLE "registration_members" ADD CONSTRAINT "registration_members_request_fkey"
    FOREIGN KEY ("request_id", "university_id", "academic_term_id")
    REFERENCES "registration_requests"("id", "university_id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "registration_members" ADD CONSTRAINT "registration_members_student_fkey"
    FOREIGN KEY ("student_id", "university_id")
    REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "registration_members"
    ADD CONSTRAINT "registration_members_response_check"
        CHECK (("status" = 'PENDING') = ("responded_at" IS NULL)),
    ADD CONSTRAINT "registration_members_declined_check"
        CHECK ("status" <> 'DECLINED' OR NOT "is_active");

-- A student is an active member of at most one open registration per term.
CREATE UNIQUE INDEX "registration_members_active_student_term_key"
    ON "registration_members" ("student_id", "academic_term_id") WHERE "is_active";

-- Existing requests become one-member (representative) registrations. Done before the
-- guard trigger exists because approved and rejected requests are not open.
INSERT INTO "registration_members"
    ("request_id", "student_id", "university_id", "academic_term_id", "status", "is_active", "responded_at", "created_at")
SELECT r."id", r."student_id", r."university_id", r."academic_term_id", 'CONFIRMED',
       r."status" IN ('PENDING', 'REVISION_REQUESTED'), r."created_at", r."created_at"
  FROM "registration_requests" r;

-- Custom SQL below: not expressible in schema.prisma.
-- A student of a COMPLETED project can never join another project or registration.
CREATE FUNCTION "public"."assert_not_graduated"(p_student uuid, p_what text)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM "public"."project_students" ps
          JOIN "public"."projects" p ON p."id" = ps."project_id"
         WHERE ps."student_id" = p_student AND p."status" = 'COMPLETED'
    ) THEN
        RAISE EXCEPTION '%: the student already completed a graduation project', p_what
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION "public"."project_members_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_TABLE_NAME = 'project_students' THEN
        IF TG_OP = 'INSERT' THEN
            PERFORM "public"."assert_user_role"(NEW."student_id", 'STUDENT', TG_TABLE_NAME);
            PERFORM "public"."assert_not_graduated"(NEW."student_id", TG_TABLE_NAME);
            IF NOT NEW."is_active" THEN
                RAISE EXCEPTION '%: a membership starts active', TG_TABLE_NAME
                    USING ERRCODE = 'integrity_constraint_violation';
            END IF;
            RETURN NEW;
        END IF;
        -- The only update: deactivation when the project was cancelled.
        IF TG_OP = 'UPDATE'
            AND OLD."is_active" AND NOT NEW."is_active"
            AND NEW."project_id" = OLD."project_id" AND NEW."student_id" = OLD."student_id"
            AND NEW."university_id" = OLD."university_id" AND NEW."academic_term_id" = OLD."academic_term_id"
            AND NEW."created_at" = OLD."created_at"
            AND EXISTS (SELECT 1 FROM "public"."projects" p WHERE p."id" = NEW."project_id" AND p."status" = 'CANCELLED')
        THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION '%: membership rows are insert-only (deactivated only by cancellation)', TG_TABLE_NAME
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION '%: membership rows are insert-only in this milestone', TG_TABLE_NAME
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    PERFORM "public"."assert_user_role"(NEW."lecturer_id", 'LECTURER', TG_TABLE_NAME);
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "public"."registration_requests_guard"()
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

    IF (OLD."status" = 'PENDING' AND NEW."status" IN ('PENDING', 'REVISION_REQUESTED', 'APPROVED', 'REJECTED', 'WITHDRAWN'))
        OR (OLD."status" = 'REVISION_REQUESTED' AND NEW."status" IN ('REVISION_REQUESTED', 'PENDING', 'WITHDRAWN'))
    THEN
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'registration_requests: invalid status transition or edit of a closed request'
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

-- Members: insert while the request is pending; afterwards only a one-way response and
-- deactivation. Rows are never deleted.
CREATE FUNCTION "public"."registration_members_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    req_status "public"."registration_status";
    req_student uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'registration_members: rows are never deleted'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    SELECT r."status", r."student_id" INTO req_status, req_student
      FROM "public"."registration_requests" r WHERE r."id" = NEW."request_id";

    IF TG_OP = 'INSERT' THEN
        PERFORM "public"."assert_user_role"(NEW."student_id", 'STUDENT', 'registration_members.student_id');
        PERFORM "public"."assert_not_graduated"(NEW."student_id", 'registration_members');
        IF req_status IS DISTINCT FROM 'PENDING' OR NOT NEW."is_active"
            OR (NEW."student_id" = req_student) <> (NEW."status" = 'CONFIRMED')
        THEN
            RAISE EXCEPTION 'registration_members: members join a pending request; only the representative starts confirmed'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW."request_id" IS DISTINCT FROM OLD."request_id"
        OR NEW."student_id" IS DISTINCT FROM OLD."student_id"
        OR NEW."university_id" IS DISTINCT FROM OLD."university_id"
        OR NEW."academic_term_id" IS DISTINCT FROM OLD."academic_term_id"
        OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
        OR (NEW."is_active" AND NOT OLD."is_active")
        OR (NEW."status" <> OLD."status" AND (
                OLD."status" <> 'PENDING' OR NEW."status" = 'PENDING'
                OR NOT OLD."is_active" OR req_status NOT IN ('PENDING', 'REVISION_REQUESTED')))
    THEN
        RAISE EXCEPTION 'registration_members: invalid member change'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "registration_members_guard_trg"
    BEFORE INSERT OR UPDATE OR DELETE ON "public"."registration_members"
    FOR EACH ROW EXECUTE FUNCTION "public"."registration_members_guard"();

-- Leaving the open states (approval, rejection, withdrawal) releases the members' claim.
CREATE FUNCTION "public"."registration_requests_release_members"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    UPDATE "public"."registration_members" SET "is_active" = false
     WHERE "request_id" = NEW."id" AND "is_active";
    RETURN NULL;
END;
$$;

CREATE TRIGGER "registration_requests_release_members_trg"
    AFTER UPDATE OF "status" ON "public"."registration_requests"
    FOR EACH ROW
    WHEN (OLD."status" IN ('PENDING', 'REVISION_REQUESTED') AND NEW."status" NOT IN ('PENDING', 'REVISION_REQUESTED'))
    EXECUTE FUNCTION "public"."registration_requests_release_members"();

-- Projects: terminal states stay terminal, cancellation is attributable, and cancelling
-- releases the students for a new registration (membership rows are kept as history).
CREATE FUNCTION "public"."projects_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
        OR NEW."university_id" IS DISTINCT FROM OLD."university_id"
        OR NEW."academic_term_id" IS DISTINCT FROM OLD."academic_term_id"
        OR NEW."source" IS DISTINCT FROM OLD."source"
        OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
        OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
    THEN
        RAISE EXCEPTION 'projects: identity is immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF OLD."status" IN ('COMPLETED', 'CANCELLED') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
        RAISE EXCEPTION 'projects: % is a terminal status', OLD."status"
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF OLD."status" = 'CANCELLED' AND (
        NEW."cancelled_at" IS DISTINCT FROM OLD."cancelled_at"
        OR NEW."cancelled_by" IS DISTINCT FROM OLD."cancelled_by"
        OR NEW."cancellation_reason" IS DISTINCT FROM OLD."cancellation_reason"
        OR NEW."title" IS DISTINCT FROM OLD."title"
        OR NEW."description" IS DISTINCT FROM OLD."description")
    THEN
        RAISE EXCEPTION 'projects: a cancelled project is read-only'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW."status" = 'CANCELLED' AND OLD."status" <> 'CANCELLED' AND NOT EXISTS (
        SELECT 1 FROM "public"."users" u
         WHERE u."id" = NEW."cancelled_by" AND u."role" = 'UNIVERSITY_ADMIN'
           AND u."university_id" = NEW."university_id"
    ) THEN
        RAISE EXCEPTION 'projects: only an administrator of the same university may cancel'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "projects_guard_trg"
    BEFORE UPDATE ON "public"."projects"
    FOR EACH ROW EXECUTE FUNCTION "public"."projects_guard"();

CREATE FUNCTION "public"."projects_release_students"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    UPDATE "public"."project_students" SET "is_active" = false
     WHERE "project_id" = NEW."id" AND "is_active";
    RETURN NULL;
END;
$$;

CREATE TRIGGER "projects_release_students_trg"
    AFTER UPDATE OF "status" ON "public"."projects"
    FOR EACH ROW
    WHEN (NEW."status" = 'CANCELLED' AND OLD."status" <> 'CANCELLED')
    EXECUTE FUNCTION "public"."projects_release_students"();

-- Same Data API defense as the other tables (D-014).
DO $$
DECLARE
    fn text;
    api_role text;
BEGIN
    ALTER TABLE public."registration_members" ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public."registration_members" FROM PUBLIC;
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', 'registration_members', api_role);
        END IF;
    END LOOP;

    FOREACH fn IN ARRAY ARRAY[
        'assert_not_graduated(uuid, text)', 'registration_members_guard()',
        'registration_requests_release_members()', 'projects_guard()', 'projects_release_students()'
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
