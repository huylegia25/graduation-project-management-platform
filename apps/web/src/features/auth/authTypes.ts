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

export type ServerRevocation = 'confirmed' | 'failed' | 'not-applicable'

export interface LogoutOutcome {
  /** The local session is always cleared by logout. */
  localSignOut: true
  /** Whether the server confirmed that the session was revoked. */
  serverRevocation: ServerRevocation
}

export function isUserRole(value: unknown): value is UserRole {
  return USER_ROLES.some((role) => role === value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseAuthenticatedUser(value: unknown): AuthenticatedUser | null {
  if (!isRecord(value)) return null
  const { id, email, fullName, role, universityId, mustChangePassword } = value
  if (
    typeof id !== 'string' ||
    typeof email !== 'string' ||
    typeof fullName !== 'string' ||
    !isUserRole(role) ||
    !(universityId === null || typeof universityId === 'string') ||
    typeof mustChangePassword !== 'boolean'
  ) {
    return null
  }
  return { id, email, fullName, role, universityId, mustChangePassword }
}

export function parseTokenPair(value: unknown): TokenPair | null {
  if (!isRecord(value)) return null
  const { accessToken, refreshToken, tokenType, expiresIn } = value
  if (
    typeof accessToken !== 'string' ||
    accessToken === '' ||
    typeof refreshToken !== 'string' ||
    refreshToken === '' ||
    tokenType !== 'Bearer' ||
    typeof expiresIn !== 'number'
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

export function parseErrorBody(status: number, body: unknown): HttpFailure {
  const failure: HttpFailure = { kind: 'http', status }
  if (!isRecord(body)) return failure
  if (typeof body.code === 'string' && /^[A-Z_]{1,64}$/.test(body.code)) {
    failure.code = body.code
  }
  if (Array.isArray(body.details)) {
    const details: ValidationDetail[] = []
    for (const entry of body.details) {
      if (
        isRecord(entry) &&
        (entry.field === null || typeof entry.field === 'string') &&
        Array.isArray(entry.rules) &&
        entry.rules.every((rule) => typeof rule === 'string')
      ) {
        details.push({ field: entry.field, rules: entry.rules as string[] })
      }
    }
    if (details.length > 0) failure.details = details
  }
  return failure
}
