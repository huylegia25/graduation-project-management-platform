import { APPLICATION_TERMS, COMMON_BASE_WORDS } from './common-passwords.js';

// Approved policy (D-013): length only, no composition rules.
export const MIN_PASSWORD_LENGTH = 15;
export const MAX_PASSWORD_LENGTH = 128;
/**
 * Ceiling on the raw request value (UTF-16 units, before NFKC). The policy
 * limits the normalized length, and normalization can shrink or grow a raw
 * value, so every endpoint that accepts a password uses this same raw limit:
 * whatever change-password accepts, login accepts too.
 */
export const MAX_RAW_PASSWORD_LENGTH = 1024;

export type PasswordRule =
  | 'minLength'
  | 'maxLength'
  | 'commonPassword'
  | 'containsAccountInfo'
  | 'sameAsCurrent';

export interface PasswordContext {
  email?: string;
  fullName?: string;
  universityCode?: string | null;
}

const MIN_CONTEXT_TERM_LENGTH = 4;
const BASE_WORDS = new Set(COMMON_BASE_WORDS);
const MAX_WORD_LENGTH = Math.max(...COMMON_BASE_WORDS.map((w) => w.length));

/**
 * The same normalization the PasswordHasher applies (NFKC) before hashing, so
 * length and blocklist checks see exactly what is hashed. Whitespace is kept.
 */
export function normalizePassword(password: string): string {
  return password.normalize('NFKC');
}

/** Length in Unicode code points after normalization. */
export function passwordLength(password: string): number {
  return Array.from(normalizePassword(password)).length;
}

function compact(value: string): string {
  return normalizePassword(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function isRepeatedUnit(value: string): boolean {
  return /^(.{1,8}?)\1+$/su.test(value);
}

function isStraightSequence(value: string): boolean {
  const points = Array.from(value.toLowerCase()).map(
    (c) => c.codePointAt(0) as number,
  );
  if (points.length < 2) {
    return false;
  }
  const step = points[1] - points[0];
  return (
    Math.abs(step) === 1 &&
    points.every((p, i) => i === 0 || p - points[i - 1] === step)
  );
}

/** True when `letters` is nothing but concatenated weak base words. */
function isOnlyBaseWords(letters: string): boolean {
  if (letters.length === 0) {
    return false;
  }
  const reachable = Array.from({ length: letters.length + 1 }, () => false);
  reachable[0] = true;
  for (let end = 1; end <= letters.length; end++) {
    for (
      let length = 1;
      length <= Math.min(MAX_WORD_LENGTH, end) && !reachable[end];
      length++
    ) {
      if (
        reachable[end - length] &&
        BASE_WORDS.has(letters.slice(end - length, end))
      ) {
        reachable[end] = true;
      }
    }
  }
  return reachable[letters.length];
}

function isCommon(normalized: string): boolean {
  if (isRepeatedUnit(normalized) || isStraightSequence(normalized)) {
    return true;
  }
  const lower = normalized.toLowerCase();
  return isOnlyBaseWords(lower.replace(/[^\p{L}]/gu, ''));
}

function contextTerms(context: PasswordContext): string[] {
  const terms: string[] = [...APPLICATION_TERMS];
  const localPart = context.email?.split('@')[0];
  for (const source of [localPart, context.fullName, context.universityCode]) {
    const term = source ? compact(source) : '';
    if (term.length >= MIN_CONTEXT_TERM_LENGTH) {
      terms.push(term);
    }
  }
  return terms;
}

/**
 * Returns the violated rules (empty when the password is acceptable). The
 * rule names are static identifiers; they never contain the password.
 */
export function checkNewPassword(
  password: string,
  context: PasswordContext = {},
): PasswordRule[] {
  const length = passwordLength(password);
  if (length < MIN_PASSWORD_LENGTH) {
    return ['minLength'];
  }
  if (length > MAX_PASSWORD_LENGTH) {
    return ['maxLength'];
  }

  const violations: PasswordRule[] = [];
  const normalized = normalizePassword(password);
  if (isCommon(normalized)) {
    violations.push('commonPassword');
  }
  const squashed = compact(password);
  if (contextTerms(context).some((term) => squashed.includes(term))) {
    violations.push('containsAccountInfo');
  }
  return violations;
}
