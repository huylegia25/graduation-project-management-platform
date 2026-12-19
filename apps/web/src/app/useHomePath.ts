import { useAuth } from '../features/auth/authContext'
import { ROLE_HOME, ROUTES } from '../features/auth/roles'

/** Landing target for the current session state. */
export function useHomePath(): string {
  const { state } = useAuth()
  if (state.status === 'anonymous') return ROUTES.login
  if (state.status === 'password-change-required') return ROUTES.changePassword
  return ROLE_HOME[state.user.role]
}
