import type { ApiFailure, LogoutOutcome } from './authTypes'

type Failure = ApiFailure

const SERVICE = 'The service is temporarily unavailable. Try again in a few minutes.'
const NETWORK = 'Cannot reach the server. Check your connection and try again.'
const UNEXPECTED = 'The server returned an unexpected response. Try again later.'

function common(failure: Failure): string | null {
  if (failure.kind === 'network') return NETWORK
  if (failure.kind === 'invalid-response') return UNEXPECTED
  if (failure.kind === 'http') {
    if (failure.status === 429) return 'Too many attempts. Wait a moment and try again.'
    if (failure.status >= 500) return SERVICE
  }
  return null
}

/** Login failures are generic on purpose: the backend does not reveal lockout or account state. */
export function describeLoginFailure(failure: Failure): string {
  return (
    common(failure) ??
    (failure.kind === 'http' && failure.status === 401
      ? 'Invalid email or password, or the account is not available.'
      : failure.kind === 'http' && failure.status === 400
        ? 'Check the email and password you entered.'
        : 'Sign-in could not be completed. Try again.')
  )
}

export type PasswordRuleMessages = Partial<Record<string, string>>

export const PASSWORD_RULE_MESSAGES: PasswordRuleMessages = {
  minLength: 'The new password is too short.',
  maxLength: 'The new password is too long.',
  commonPassword: 'This password is too common. Choose a different one.',
  containsAccountInfo: 'The password must not contain your email or name.',
  sameAsCurrent: 'The new password must differ from the current one.',
}

export interface ChangePasswordError {
  message: string
  /** The session can no longer be used: the user must sign in again. */
  sessionLost: boolean
}

export function describeChangePasswordFailure(failure: Failure): ChangePasswordError {
  if (failure.kind === 'unauthenticated' || (failure.kind === 'http' && failure.status === 401)) {
    return {
      message: 'Your session has expired. Sign in again to change your password.',
      sessionLost: true,
    }
  }
  if (failure.kind === 'http' && failure.status === 403) {
    return {
      message: 'The current password is incorrect, or the account is temporarily locked.',
      sessionLost: false,
    }
  }
  if (failure.kind === 'http' && failure.status === 400) {
    const rules = (failure.details ?? []).flatMap((detail) => detail.rules)
    const messages = rules
      .map((rule) => PASSWORD_RULE_MESSAGES[rule])
      .filter((message): message is string => Boolean(message))
    return {
      message: messages.length > 0 ? messages.join(' ') : 'The new password was not accepted.',
      sessionLost: false,
    }
  }
  return {
    message:
      failure.kind === 'invalid-response'
        ? 'The server returned an unexpected response. Your password may not have changed; sign in again to check.'
        : (common(failure) ?? 'The password could not be changed. Try again.'),
    sessionLost: false,
  }
}

export type LoginNotice =
  | { kind: 'expired' }
  | { kind: 'password-changed' }
  | { kind: 'signed-out'; revocation: LogoutOutcome['serverRevocation'] }
  | { kind: 'signed-out-all' }

export function describeNotice(notice: LoginNotice): {
  severity: 'info' | 'success' | 'warning'
  message: string
} {
  switch (notice.kind) {
    case 'expired':
      return { severity: 'info', message: 'Your session has ended. Sign in again to continue.' }
    case 'password-changed':
      return {
        severity: 'success',
        message: 'Password changed. Sign in with your new password.',
      }
    case 'signed-out-all':
      return {
        severity: 'success',
        message: 'The server confirmed the request to sign out of all devices. Sign in again to continue.',
      }
    case 'signed-out':
      return notice.revocation === 'unconfirmed'
        ? {
            severity: 'warning',
            message:
              'You are signed out on this device, but the server did not confirm that the session was revoked. On a shared computer, sign in again and use "Sign out of all devices".',
          }
        : {
            severity: 'success',
            message:
              notice.revocation === 'acknowledged'
                ? 'You are signed out on this device. The server acknowledged the sign-out request.'
                : 'You are signed out.',
          }
  }
}

export function describeLogoutAllFailure(failure: Failure): string {
  return `Could not sign out of all devices; you are still signed in. ${
    common(failure) ?? 'Try again.'
  }`
}
