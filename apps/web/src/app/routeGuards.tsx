import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '../features/auth/authContext'
import { ROUTES } from '../features/auth/roles'
import type { UserRole } from '../features/auth/authTypes'
import { useHomePath } from './useHomePath'

/** UX-level gate only: the backend remains the authorization boundary. */
export function RequireAuth() {
  const { state } = useAuth()
  const location = useLocation()
  if (state.status === 'anonymous') {
    const from = `${location.pathname}${location.search}`
    return <Navigate to={ROUTES.login} replace state={{ from }} />
  }
  return <Outlet />
}

/** Mandatory password change takes precedence over any role route. */
export function RequireActiveAccount() {
  const { state } = useAuth()
  if (state.status === 'password-change-required') {
    return <Navigate to={ROUTES.changePassword} replace />
  }
  return <Outlet />
}

export function RequireRole({ role }: { role: UserRole }) {
  const { state } = useAuth()
  if (state.status === 'authenticated' && state.user.role !== role) {
    return <Navigate to={ROUTES.forbidden} replace />
  }
  return <Outlet />
}

export function HomeRedirect() {
  return <Navigate to={useHomePath()} replace />
}
