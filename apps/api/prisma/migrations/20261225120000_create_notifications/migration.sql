BEGIN;

CREATE TABLE public."notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "university_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "subject" VARCHAR(255) NOT NULL,
    "message" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notifications_recipient_fkey" FOREIGN KEY ("recipient_id", "university_id")
      REFERENCES public."users" ("id", "university_id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "notifications_inbox_idx"
    ON public."notifications" ("university_id", "recipient_id", "created_at", "id");
ALTER TABLE public."notifications" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."notifications" FROM PUBLIC;

DO $$
DECLARE api_role text;
BEGIN
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = api_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.notifications FROM %I', api_role);
        END IF;
    END LOOP;
END
$$;

COMMIT;
