-- Milestone 6: progress reports and final documents (versioned, reviewed, append-only history).
-- Additive: no earlier migration is touched. Made atomic explicitly.
BEGIN;

CREATE TYPE "public"."submission_status" AS ENUM ('SUBMITTED', 'REVISION_REQUESTED', 'APPROVED');
CREATE TYPE "public"."review_decision" AS ENUM ('APPROVED', 'REVISION_REQUESTED');
CREATE TYPE "public"."document_file_type" AS ENUM ('PDF', 'DOC', 'DOCX');

-- One report per project and reporting period; its content lives in append-only versions.
CREATE TABLE "progress_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "period_number" INTEGER NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "submission_status" NOT NULL DEFAULT 'SUBMITTED',
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "progress_reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "progress_reports_period_check" CHECK ("period_number" >= 1 AND "period_end" >= "period_start"),
    CONSTRAINT "progress_reports_version_check" CHECK ("current_version" >= 1)
);
CREATE UNIQUE INDEX "progress_reports_project_id_period_number_key" ON "progress_reports"("project_id", "period_number");
CREATE UNIQUE INDEX "progress_reports_id_university_id_key" ON "progress_reports"("id", "university_id");
CREATE INDEX "progress_reports_university_id_status_idx" ON "progress_reports"("university_id", "status");
ALTER TABLE "progress_reports" ADD CONSTRAINT "progress_reports_project_fkey"
    FOREIGN KEY ("project_id", "university_id", "academic_term_id")
    REFERENCES "projects"("id", "university_id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "progress_report_versions" (
    "report_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "university_id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "submitted_by" UUID NOT NULL,
    "is_late" BOOLEAN NOT NULL DEFAULT false,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "progress_report_versions_pkey" PRIMARY KEY ("report_id", "version_number"),
    CONSTRAINT "progress_report_versions_content_check" CHECK (length(btrim("content")) > 0)
);
ALTER TABLE "progress_report_versions" ADD CONSTRAINT "progress_report_versions_report_fkey"
    FOREIGN KEY ("report_id", "university_id")
    REFERENCES "progress_reports"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "progress_report_versions" ADD CONSTRAINT "progress_report_versions_submitter_fkey"
    FOREIGN KEY ("submitted_by", "university_id")
    REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- At most one review per submitted version.
CREATE TABLE "progress_report_reviews" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "report_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "university_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "decision" "review_decision" NOT NULL,
    "feedback" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "progress_report_reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "progress_report_reviews_feedback_check"
        CHECK ("decision" = 'APPROVED' OR length(btrim(coalesce("feedback", ''))) > 0)
);
CREATE UNIQUE INDEX "progress_report_reviews_report_id_version_number_key"
    ON "progress_report_reviews"("report_id", "version_number");
ALTER TABLE "progress_report_reviews" ADD CONSTRAINT "progress_report_reviews_version_fkey"
    FOREIGN KEY ("report_id", "version_number")
    REFERENCES "progress_report_versions"("report_id", "version_number") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "progress_report_reviews" ADD CONSTRAINT "progress_report_reviews_reviewer_fkey"
    FOREIGN KEY ("reviewer_id", "university_id")
    REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Each row is one uploaded version of the project's final document; the file itself lives in storage.
CREATE TABLE "project_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "university_id" UUID NOT NULL,
    "academic_term_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "original_filename" VARCHAR(255) NOT NULL,
    "file_type" "document_file_type" NOT NULL,
    "content_type" VARCHAR(150) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "status" "submission_status" NOT NULL DEFAULT 'SUBMITTED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "project_documents_size_check" CHECK ("size_bytes" > 0 AND "version_number" >= 1)
);
CREATE UNIQUE INDEX "project_documents_project_id_version_number_key" ON "project_documents"("project_id", "version_number");
CREATE UNIQUE INDEX "project_documents_storage_key_key" ON "project_documents"("storage_key");
CREATE UNIQUE INDEX "project_documents_id_university_id_key" ON "project_documents"("id", "university_id");
CREATE INDEX "project_documents_university_id_status_idx" ON "project_documents"("university_id", "status");
ALTER TABLE "project_documents" ADD CONSTRAINT "project_documents_project_fkey"
    FOREIGN KEY ("project_id", "university_id", "academic_term_id")
    REFERENCES "projects"("id", "university_id", "academic_term_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "project_documents" ADD CONSTRAINT "project_documents_uploader_fkey"
    FOREIGN KEY ("uploaded_by", "university_id")
    REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "project_document_reviews" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "document_id" UUID NOT NULL,
    "university_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "decision" "review_decision" NOT NULL,
    "feedback" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_document_reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "project_document_reviews_feedback_check"
        CHECK ("decision" = 'APPROVED' OR length(btrim(coalesce("feedback", ''))) > 0)
);
CREATE UNIQUE INDEX "project_document_reviews_document_id_key" ON "project_document_reviews"("document_id");
ALTER TABLE "project_document_reviews" ADD CONSTRAINT "project_document_reviews_document_fkey"
    FOREIGN KEY ("document_id", "university_id")
    REFERENCES "project_documents"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "project_document_reviews" ADD CONSTRAINT "project_document_reviews_reviewer_fkey"
    FOREIGN KEY ("reviewer_id", "university_id")
    REFERENCES "users"("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- History is append-only (reuses append_only_guard from the Milestone 5 migration).
CREATE TRIGGER "progress_report_versions_immutable_trg"
    BEFORE UPDATE OR DELETE ON "public"."progress_report_versions"
    FOR EACH ROW EXECUTE FUNCTION "public"."append_only_guard"();
CREATE TRIGGER "progress_report_reviews_immutable_trg"
    BEFORE UPDATE OR DELETE ON "public"."progress_report_reviews"
    FOR EACH ROW EXECUTE FUNCTION "public"."append_only_guard"();
CREATE TRIGGER "project_document_reviews_immutable_trg"
    BEFORE UPDATE OR DELETE ON "public"."project_document_reviews"
    FOR EACH ROW EXECUTE FUNCTION "public"."append_only_guard"();

-- Reports and uploaded document versions are never deleted; only their review state may change.
CREATE FUNCTION "public"."submission_rows_guard"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION '%: rows cannot be deleted', TG_TABLE_NAME
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF TG_TABLE_NAME = 'project_documents' THEN
        IF (NEW."id", NEW."project_id", NEW."version_number", NEW."storage_key", NEW."sha256",
            NEW."size_bytes", NEW."uploaded_by", NEW."original_filename")
           IS DISTINCT FROM
           (OLD."id", OLD."project_id", OLD."version_number", OLD."storage_key", OLD."sha256",
            OLD."size_bytes", OLD."uploaded_by", OLD."original_filename") THEN
            RAISE EXCEPTION 'project_documents: the uploaded file record is immutable'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
    ELSIF (NEW."id", NEW."project_id", NEW."period_number", NEW."due_at")
          IS DISTINCT FROM (OLD."id", OLD."project_id", OLD."period_number", OLD."due_at") THEN
        RAISE EXCEPTION 'progress_reports: the report period is immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "progress_reports_guard_trg"
    BEFORE UPDATE OR DELETE ON "public"."progress_reports"
    FOR EACH ROW EXECUTE FUNCTION "public"."submission_rows_guard"();
CREATE TRIGGER "project_documents_guard_trg"
    BEFORE UPDATE OR DELETE ON "public"."project_documents"
    FOR EACH ROW EXECUTE FUNCTION "public"."submission_rows_guard"();

-- Same Data API defense as the other tables (D-014).
DO $$
DECLARE
    tbl text;
    api_role text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'progress_reports', 'progress_report_versions', 'progress_report_reviews',
        'project_documents', 'project_document_reviews'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);
        FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
            IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
                EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, api_role);
            END IF;
        END LOOP;
    END LOOP;

    EXECUTE 'REVOKE ALL ON FUNCTION public.submission_rows_guard() FROM PUBLIC';
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
            EXECUTE format('REVOKE ALL ON FUNCTION public.submission_rows_guard() FROM %I', api_role);
        END IF;
    END LOOP;
END
$$;

COMMIT;
