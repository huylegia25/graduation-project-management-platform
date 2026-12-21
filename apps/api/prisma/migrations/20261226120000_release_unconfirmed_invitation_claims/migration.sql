BEGIN;

-- Pending invitations remain active for responding, but only a confirmed
-- membership claims a place. Replacing the index narrows its existing key set.
CREATE UNIQUE INDEX "registration_members_confirmed_student_term_key"
    ON "registration_members" ("student_id", "academic_term_id")
    WHERE "is_active" AND "status" = 'CONFIRMED';
DROP INDEX "registration_members_active_student_term_key";

COMMIT;
