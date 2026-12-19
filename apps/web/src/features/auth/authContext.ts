import { createContext, useContext } from 'react'
import type {
  ApiResult,
  AuthenticatedUser,
  LogoutOutcome,
  SessionState,
} from './authTypes'
import type { LoginNotice } from './authMessages'

export interface AuthContextValue {
  /** Session state without token values. */
  state: SessionState
  /** Why the user is anonymous (sign-out outcome, expiry, password change), shown on the login page. */
  notice: LoginNotice | null
  clearNotice(): void
  login(email: string, password: string): Promise<ApiResult<AuthenticatedUser>>
  logout(): Promise<LogoutOutcome>
  logoutAll(): Promise<ApiResult<null>>
  changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<ApiResult<null>>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
