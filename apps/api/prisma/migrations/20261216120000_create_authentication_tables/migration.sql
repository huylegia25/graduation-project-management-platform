-- Milestone 2 / S2-A: authentication tables (D-014).
-- Prisma Migrate does not wrap PostgreSQL migrations in a transaction, so the
-- whole migration is made atomic explicitly. Every statement below is
-- transaction-safe. This migration only adds objects; it changes nothing that
-- earlier migrations created.
BEGIN;

-- CreateEnum
CREATE TYPE "public"."user_role" AS ENUM ('PLATFORM_ADMIN', 'UNIVERSITY_ADMIN', 'LECTURER', 'STUDENT');

-- CreateTable
CREATE TABLE "universities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "universities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "university_id" UUID,
    "role" "user_role" NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "full_name" VARCHAR(255) NOT NULL,
    "password_hash" VARCHAR(512) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "must_change_password" BOOLEAN NOT NULL DEFAULT false,
    "session_version" INTEGER NOT NULL DEFAULT 1,
    "password_changed_at" TIMESTAMPTZ(3),
    "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
    "first_failed_login_at" TIMESTAMPTZ(3),
    "locked_until" TIMESTAMPTZ(3),
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_session_families" (
    "id" VARCHAR(64) NOT NULL,
    "user_id" UUID NOT NULL,
    "session_id" VARCHAR(64) NOT NULL,
    "session_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" VARCHAR(32),

    CONSTRAINT "auth_session_families_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_refresh_tokens" (
    "id" VARCHAR(64) NOT NULL,
    "family_id" VARCHAR(64) NOT NULL,
    "claims" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "auth_refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "universities_code_key" ON "universities"("code");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_university_id_role_idx" ON "users"("university_id", "role");

-- CreateIndex
CREATE INDEX "users_university_id_is_active_idx" ON "users"("university_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "auth_session_families_session_id_key" ON "auth_session_families"("session_id");

-- CreateIndex
CREATE INDEX "auth_session_families_user_id_idx" ON "auth_session_families"("user_id");

-- CreateIndex
CREATE INDEX "auth_session_families_expires_at_idx" ON "auth_session_families"("expires_at");

-- CreateIndex
CREATE INDEX "auth_refresh_tokens_family_id_idx" ON "auth_refresh_tokens"("family_id");

-- CreateIndex
CREATE INDEX "auth_refresh_tokens_expires_at_idx" ON "auth_refresh_tokens"("expires_at");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_university_id_fkey" FOREIGN KEY ("university_id") REFERENCES "universities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "auth_session_families" ADD CONSTRAINT "auth_session_families_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "auth_refresh_tokens" ADD CONSTRAINT "auth_refresh_tokens_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "auth_session_families"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Custom SQL below: not expressible in schema.prisma.

-- Data integrity checks. Case folding uses the database's lower(); the application
-- must normalize identically (trim, then lower case) before writing.
ALTER TABLE "public"."universities"
    ADD CONSTRAINT "universities_code_format_check"
        CHECK ("code" ~ '^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$'),
    ADD CONSTRAINT "universities_name_not_blank_check"
        CHECK (btrim("name") <> '' AND "name" = btrim("name"));

ALTER TABLE "public"."users"
    ADD CONSTRAINT "users_email_normalized_check"
        CHECK ("email" = lower(btrim("email")) AND "email" ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
    ADD CONSTRAINT "users_full_name_not_blank_check"
        CHECK (btrim("full_name") <> '' AND "full_name" = btrim("full_name")),
    ADD CONSTRAINT "users_password_hash_length_check"
        CHECK (char_length("password_hash") >= 20),
    -- PLATFORM_ADMIN has no university; every other role has exactly one.
    ADD CONSTRAINT "users_role_university_check"
        CHECK (("role" = 'PLATFORM_ADMIN') = ("university_id" IS NULL)),
    ADD CONSTRAINT "users_session_version_positive_check"
        CHECK ("session_version" >= 1),
    ADD CONSTRAINT "users_failed_login_attempts_check"
        CHECK ("failed_login_attempts" >= 0
               AND ("failed_login_attempts" = 0 OR "first_failed_login_at" IS NOT NULL));

ALTER TABLE "public"."auth_session_families"
    ADD CONSTRAINT "auth_session_families_id_format_check"
        CHECK ("id" ~ '^[A-Za-z0-9_-]{16,64}$'),
    ADD CONSTRAINT "auth_session_families_session_id_format_check"
        CHECK ("session_id" ~ '^[A-Za-z0-9_-]{16,64}$'),
    ADD CONSTRAINT "auth_session_families_session_version_positive_check"
        CHECK ("session_version" >= 1),
    -- Absolute session lifetime is at most 7 days (D-013).
    ADD CONSTRAINT "auth_session_families_expiry_check"
        CHECK ("expires_at" > "created_at" AND "expires_at" <= "created_at" + interval '7 days'),
    ADD CONSTRAINT "auth_session_families_revocation_check"
        CHECK (("revoked_at" IS NULL) = ("revoke_reason" IS NULL)),
    ADD CONSTRAINT "auth_session_families_revoke_reason_check"
        CHECK ("revoke_reason" IS NULL OR "revoke_reason" IN
               ('UNSPECIFIED', 'LOGOUT', 'LOGOUT_ALL', 'PASSWORD_CHANGE', 'REUSE_DETECTED',
                'USER_DEACTIVATED', 'UNIVERSITY_DEACTIVATED', 'EXPIRED_PURGE'));

ALTER TABLE "public"."auth_refresh_tokens"
    -- The id is the package's SHA-256 digest of the token (base64url), never the token.
    ADD CONSTRAINT "auth_refresh_tokens_id_format_check"
        CHECK ("id" ~ '^[A-Za-z0-9_-]{16,64}$'),
    ADD CONSTRAINT "auth_refresh_tokens_claims_object_check"
        CHECK ("claims" IS NULL OR jsonb_typeof("claims") = 'object'),
    ADD CONSTRAINT "auth_refresh_tokens_expiry_check"
        CHECK ("expires_at" > "created_at"),
    ADD CONSTRAINT "auth_refresh_tokens_used_at_check"
        CHECK ("used_at" IS NULL OR "used_at" >= "created_at");

-- Tenant roots: id and created_at never change. Deactivating a university makes
-- every session of its users obsolete in the same transaction by raising their
-- session_version (the users trigger below then accepts the change).
CREATE FUNCTION "public"."universities_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
        RAISE EXCEPTION 'universities: id and created_at are immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF OLD."is_active" AND NOT NEW."is_active" THEN
        UPDATE "public"."users"
           SET "session_version" = "session_version" + 1
         WHERE "university_id" = NEW."id";
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "universities_guard_update_trg"
    BEFORE UPDATE ON "public"."universities"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."universities_guard_update"();

-- session_version is monotonic, and every change that must end existing sessions
-- (new password hash, role, university, deactivation) must raise it in the same
-- UPDATE. A service that forgets to revoke sessions fails here instead.
CREATE FUNCTION "public"."users_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
        RAISE EXCEPTION 'users: id and created_at are immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW."session_version" < OLD."session_version" THEN
        RAISE EXCEPTION 'users: session_version must not decrease'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW."session_version" = OLD."session_version" AND (
        NEW."password_hash" IS DISTINCT FROM OLD."password_hash"
        OR NEW."role" IS DISTINCT FROM OLD."role"
        OR NEW."university_id" IS DISTINCT FROM OLD."university_id"
        OR (OLD."is_active" AND NOT NEW."is_active")
    ) THEN
        RAISE EXCEPTION 'users: changing the password hash, role, university, or deactivating requires raising session_version'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "users_guard_update_trg"
    BEFORE UPDATE ON "public"."users"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."users_guard_update"();

-- A session family can only be created for an active user of an active university,
-- bound to the user's CURRENT session_version. The user row is locked FOR SHARE, so
-- a concurrent version bump (logout-all, password change, deactivation) either
-- commits first (this insert then fails the version check) or waits for this
-- transaction (and the new family is then obsolete at once).
CREATE FUNCTION "public"."auth_session_families_guard_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    account RECORD;
BEGIN
    SELECT u."session_version", u."is_active", (un."id" IS NULL OR un."is_active") AS "university_ok"
      INTO account
      FROM "public"."users" u
      LEFT JOIN "public"."universities" un ON un."id" = u."university_id"
     WHERE u."id" = NEW."user_id"
       FOR SHARE OF u;

    IF NOT FOUND OR NOT account."is_active" OR NOT account."university_ok" THEN
        RAISE EXCEPTION 'auth_session_families: user or university is not active'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW."session_version" <> account."session_version" THEN
        RAISE EXCEPTION 'auth_session_families: session_version is not the current user session_version'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW."revoked_at" IS NOT NULL THEN
        RAISE EXCEPTION 'auth_session_families: a family cannot be created revoked'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "auth_session_families_guard_insert_trg"
    BEFORE INSERT ON "public"."auth_session_families"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."auth_session_families_guard_insert"();

-- Only revocation may change a family, and revoked_at is write-once evidence.
CREATE FUNCTION "public"."auth_session_families_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
        OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
        OR NEW."session_id" IS DISTINCT FROM OLD."session_id"
        OR NEW."session_version" IS DISTINCT FROM OLD."session_version"
        OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
        OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at"
    THEN
        RAISE EXCEPTION 'auth_session_families: only revoked_at and revoke_reason may change'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF OLD."revoked_at" IS NOT NULL
        AND (NEW."revoked_at" IS DISTINCT FROM OLD."revoked_at"
             OR NEW."revoke_reason" IS DISTINCT FROM OLD."revoke_reason")
    THEN
        RAISE EXCEPTION 'auth_session_families: revocation is write-once'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "auth_session_families_guard_update_trg"
    BEFORE UPDATE ON "public"."auth_session_families"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."auth_session_families_guard_update"();

-- A token never outlives its family. The token is intentionally still accepted for a
-- revoked family (the package saves a successor even when it lost a race); it is
-- unusable because usability is decided from the family, see D-014.
CREATE FUNCTION "public"."auth_refresh_tokens_guard_insert"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    family_expires_at timestamptz;
BEGIN
    SELECT f."expires_at" INTO family_expires_at
      FROM "public"."auth_session_families" f
     WHERE f."id" = NEW."family_id"
       FOR SHARE;

    IF NEW."expires_at" > family_expires_at THEN
        RAISE EXCEPTION 'auth_refresh_tokens: expires_at must not exceed the family expires_at'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "auth_refresh_tokens_guard_insert_trg"
    BEFORE INSERT ON "public"."auth_refresh_tokens"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."auth_refresh_tokens_guard_insert"();

-- Only used_at may change, once.
CREATE FUNCTION "public"."auth_refresh_tokens_guard_update"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
        OR NEW."family_id" IS DISTINCT FROM OLD."family_id"
        OR NEW."claims" IS DISTINCT FROM OLD."claims"
        OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
        OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at"
    THEN
        RAISE EXCEPTION 'auth_refresh_tokens: only used_at may change'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF OLD."used_at" IS NOT NULL AND NEW."used_at" IS DISTINCT FROM OLD."used_at" THEN
        RAISE EXCEPTION 'auth_refresh_tokens: used_at is write-once'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "auth_refresh_tokens_guard_update_trg"
    BEFORE UPDATE ON "public"."auth_refresh_tokens"
    FOR EACH ROW
    EXECUTE FUNCTION "public"."auth_refresh_tokens_guard_update"();

-- Defense in depth for Supabase's Data API: RLS enabled with no policies (deny
-- all) and no privileges for PUBLIC or any API role, including service_role.
-- The backend connects as the table owner, which is not subject to RLS (FORCE ROW
-- LEVEL SECURITY is intentionally not used) and keeps full access; see D-014.
-- Roles are revoked only where they exist so the migration also replays on a plain
-- PostgreSQL shadow database; the integration tests assert the result where they do.
ALTER TABLE "public"."universities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."auth_session_families" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."auth_refresh_tokens" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."universities", "public"."users",
    "public"."auth_session_families", "public"."auth_refresh_tokens" FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."universities_guard_update"(), "public"."users_guard_update"(),
    "public"."auth_session_families_guard_insert"(), "public"."auth_session_families_guard_update"(),
    "public"."auth_refresh_tokens_guard_insert"(), "public"."auth_refresh_tokens_guard_update"() FROM PUBLIC;

DO $$
DECLARE
    api_role text;
BEGIN
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
            EXECUTE format(
                'REVOKE ALL ON TABLE public.universities, public.users, public.auth_session_families, public.auth_refresh_tokens FROM %I',
                api_role);
            EXECUTE format(
                'REVOKE ALL ON FUNCTION public.universities_guard_update(), public.users_guard_update(), public.auth_session_families_guard_insert(), public.auth_session_families_guard_update(), public.auth_refresh_tokens_guard_insert(), public.auth_refresh_tokens_guard_update() FROM %I',
                api_role);
        END IF;
    END LOOP;
END
$$;

COMMIT;
