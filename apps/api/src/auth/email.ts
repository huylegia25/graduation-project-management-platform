/**
 * Must match the users_email_normalized_check constraint (lower(btrim(email))).
 * Every write and every lookup of users.email goes through this function.
 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}
