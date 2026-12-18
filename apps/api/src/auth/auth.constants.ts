/** Source of "now" for expiry decisions; injectable so tests can fix time. */
export const AUTH_CLOCK = Symbol('AUTH_CLOCK');
export type AuthClock = () => Date;
export const systemClock: AuthClock = () => new Date();

// Approved lockout policy (D-013): 5 failures inside a 15 minute observation
// window lock the account for 15 minutes.
export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_WINDOW_MS = 15 * 60_000;
export const LOCKOUT_DURATION_MS = 15 * 60_000;

// Shared by the families.id / families.session_id CHECK constraints.
export const OPAQUE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** Absolute family lifetime ceiling enforced by auth_session_families_expiry_check. */
export const MAX_FAMILY_LIFETIME_MS = 7 * 24 * 3_600_000;

// The package computes familyExpiresAt before it reads the clock again for the
// first token's createdAt, so a first token is at most a moment later than
// (familyExpiresAt - absoluteTtl). Successors are far later than that.
export const FIRST_TOKEN_SKEW_MS = 5_000;

/** Closed list enforced by auth_session_families_revoke_reason_check. */
export type RevokeReason =
  | 'UNSPECIFIED'
  | 'LOGOUT'
  | 'LOGOUT_ALL'
  | 'PASSWORD_CHANGE'
  | 'REUSE_DETECTED'
  | 'USER_DEACTIVATED'
  | 'UNIVERSITY_DEACTIVATED'
  | 'EXPIRED_PURGE';
