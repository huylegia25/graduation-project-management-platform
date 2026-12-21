/** Contracts mirrored from apps/api/src/auth (AuthController and dto/auth.dto.ts). */

export const USER_ROLES = [
  'PLATFORM_ADMIN',
  'UNIVERSITY_ADMIN',
  'LECTURER',
  'STUDENT',
] as const

export type UserRole = (typeof USER_ROLES)[number]

export interface AuthenticatedUser {
  id: string
  email: string
  fullName: string
  role: UserRole
  universityId: string | null
  mustChangePassword: boolean
}

export interface TokenPair {
  accessToken: string
  refreshToken: string
  tokenType: 'Bearer'
  expiresIn: number
}

export interface LoginResponse extends TokenPair {
  user: AuthenticatedUser
}

/** Stable machine-readable code of the restricted-account 403 (apps/api error-codes.ts). */
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED'

export interface ValidationDetail {
  field: string | null
  rules: string[]
}

export interface HttpFailure {
  kind: 'http'
  status: number
  code?: string
  details?: ValidationDetail[]
}

/**
 * A failure that is safe to show or branch on. The backend `message` is never
 * copied: only the status, the optional machine-readable `code` and sanitized
 * validation rule names are kept.
 */
export type ApiFailure =
  | HttpFailure
  | { kind: 'network' }
  | { kind: 'invalid-response' }
  /** No usable session: never signed in, signed out, or the session could not be recovered. */
  | { kind: 'unauthenticated' }

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | ({ ok: false } & ApiFailure)

export type SessionState =
  | { status: 'anonymous' }
  | { status: 'authenticated'; user: AuthenticatedUser }
  | { status: 'password-change-required'; user: AuthenticatedUser }

/**
 * `acknowledged`: the server answered the logout request with 204. The backend
 * logout is idempotent and answers 204 for unknown, spent or revoked tokens, so
 * this is NOT proof that a live session was revoked. `unconfirmed`: the request
 * failed, or a token issued by an interrupted refresh may remain valid.
 */
export type ServerRevocation = 'acknowledged' | 'unconfirmed' | 'not-applicable'

export interface LogoutOutcome {
  /** The local session is always cleared by logout. */
  localSignOut: true
  serverRevocation: ServerRevocation
}

export function isUserRole(value: unknown): value is UserRole {
  return USER_ROLES.some((role) => role === value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Visible ASCII only: the value is sent in a header or JSON body and never decoded.
const TOKEN_CHARS = /^[\x21-\x7e]+$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_ACCESS_TOKEN_LENGTH = 8192
// Same bounds as the backend RefreshTokenDto, so a received token can be sent back.
const MIN_REFRESH_TOKEN_LENGTH = 16
const MAX_REFRESH_TOKEN_LENGTH = 256
const KNOWN_ERROR_CODES: readonly string[] = [
  PASSWORD_CHANGE_REQUIRED,
  'WORKFLOW_NOT_PUBLISHED',
  'COMPLETION_REQUIREMENTS_NOT_MET',
  'CONFIRMATION_NOT_REQUIRED',
  'CONFIRMATION_ALREADY_RECORDED',
  'TERM_CLOSED',
  'TERM_DATE_OVERLAP',
  'TERM_EXPIRED',
  'TERM_ACTIVATION_NOT_ALLOWED',
  'REGISTRATION_NOT_AVAILABLE',
  'DIRECT_CREATION_NOT_ALLOWED',
  'STUDENT_ALREADY_HAS_PROJECT',
  'OPEN_REGISTRATION_EXISTS',
  'REGISTRATION_NOT_REVIEWABLE',
  'REGISTRATION_NOT_WITHDRAWABLE',
  'MEMBER_RESPONSE_NOT_ALLOWED',
  'MEMBERS_NOT_CONFIRMED',
  'STUDENT_GRADUATED',
  'PROJECT_NOT_CANCELLABLE',
  'PROJECT_READ_ONLY',
]
const SAFE_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_.]{0,63}$/
const MAX_DETAILS = 20
const MAX_RULES = 10

export function parseAuthenticatedUser(value: unknown): AuthenticatedUser | null {
  if (!isRecord(value)) return null
  const { id, email, fullName, role, universityId, mustChangePassword } = value
  if (
    typeof id !== 'string' ||
    !UUID.test(id) ||
    typeof email !== 'string' ||
    typeof fullName !== 'string' ||
    !isUserRole(role) ||
    typeof mustChangePassword !== 'boolean'
  ) {
    return null
  }
  // Tenancy invariant of the backend schema: only PLATFORM_ADMIN has no university.
  if (role === 'PLATFORM_ADMIN') {
    if (universityId !== null) return null
    return { id, email, fullName, role, universityId: null, mustChangePassword }
  }
  if (typeof universityId !== 'string' || !UUID.test(universityId)) return null
  return { id, email, fullName, role, universityId, mustChangePassword }
}

export function parseTokenPair(value: unknown): TokenPair | null {
  if (!isRecord(value)) return null
  const { accessToken, refreshToken, tokenType, expiresIn } = value
  if (
    typeof accessToken !== 'string' ||
    accessToken.length > MAX_ACCESS_TOKEN_LENGTH ||
    !TOKEN_CHARS.test(accessToken) ||
    typeof refreshToken !== 'string' ||
    refreshToken.length < MIN_REFRESH_TOKEN_LENGTH ||
    refreshToken.length > MAX_REFRESH_TOKEN_LENGTH ||
    !TOKEN_CHARS.test(refreshToken) ||
    tokenType !== 'Bearer' ||
    typeof expiresIn !== 'number' ||
    !Number.isInteger(expiresIn) ||
    expiresIn <= 0
  ) {
    return null
  }
  return { accessToken, refreshToken, tokenType, expiresIn }
}

export function parseLoginResponse(value: unknown): LoginResponse | null {
  const tokens = parseTokenPair(value)
  const user = isRecord(value) ? parseAuthenticatedUser(value.user) : null
  return tokens && user ? { ...tokens, user } : null
}

/** Keeps only the known machine-readable code and sanitized validation identifiers. */
export function parseErrorBody(status: number, body: unknown): HttpFailure {
  const failure: HttpFailure = { kind: 'http', status }
  if (!isRecord(body)) return failure
  if (typeof body.code === 'string' && KNOWN_ERROR_CODES.includes(body.code)) {
    failure.code = body.code
  }
  if (Array.isArray(body.details)) {
    const details: ValidationDetail[] = []
    for (const entry of body.details.slice(0, MAX_DETAILS)) {
      if (
        isRecord(entry) &&
        (entry.field === null ||
          (typeof entry.field === 'string' && SAFE_IDENTIFIER.test(entry.field))) &&
        Array.isArray(entry.rules)
      ) {
        const rules = entry.rules
          .slice(0, MAX_RULES)
          .filter(
            (rule): rule is string =>
              typeof rule === 'string' && SAFE_IDENTIFIER.test(rule),
          )
        details.push({ field: entry.field, rules })
      }
    }
    if (details.length > 0) failure.details = details
  }
  return failure
}

