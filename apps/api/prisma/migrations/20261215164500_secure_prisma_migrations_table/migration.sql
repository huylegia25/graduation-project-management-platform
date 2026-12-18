-- Secure Prisma's internal migration-history table.
--
-- Supabase's default privileges grant ALL on new public tables to anon,
-- authenticated, and service_role, and Prisma creates "_prisma_migrations"
-- with those defaults. This table is internal and must never be reachable
-- through the Data API. The owner (the migration/runtime role) keeps its own
-- privileges, and FORCE ROW LEVEL SECURITY is intentionally not used so that
-- Prisma's bookkeeping is unaffected.
--
-- Shadow database compatibility: Prisma creates "_prisma_migrations" in the
-- real target database but NOT in the shadow database it replays migrations
-- into (migrate dev, migrate diff --from-migrations). The existence check
-- makes this migration a no-op there, while it takes full effect on real
-- databases, where the table always exists before migration SQL runs.
--
-- The roles anon, authenticated, and service_role must exist. The REVOKE
-- fails loudly otherwise (same policy as the previous migration).
BEGIN;

DO $$
BEGIN
    IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
        ALTER TABLE public._prisma_migrations
            ENABLE ROW LEVEL SECURITY;

        REVOKE ALL PRIVILEGES
            ON TABLE public._prisma_migrations
            FROM PUBLIC, anon, authenticated, service_role;
    END IF;
END
$$;

COMMIT;
