import { Route, Routes } from 'react-router'
import { ChangePasswordPage } from '../features/auth/ChangePasswordPage'
import { LoginPage } from '../features/auth/LoginPage'
import { ROLE_HOME, ROUTES } from '../features/auth/roles'
import { PlatformStatusPage } from '../features/platform-status/PlatformStatusPage'
import { AppShell } from './AppShell'
import { ForbiddenPage, NotFoundPage, RoleLandingPage } from './pages'
import { HomeRedirect, RequireActiveAccount, RequireAuth, RequireRole } from './routeGuards'

/** Client-side guards are UX only; the API enforces authorization. */
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path={ROUTES.login} element={<LoginPage />} />
      <Route path={ROUTES.status} element={<PlatformStatusPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route path={ROUTES.changePassword} element={<ChangePasswordPage />} />
          <Route element={<RequireActiveAccount />}>
            <Route path={ROUTES.forbidden} element={<ForbiddenPage />} />
            {(Object.keys(ROLE_HOME) as (keyof typeof ROLE_HOME)[]).map((role) => (
              <Route key={role} element={<RequireRole role={role} />}>
                <Route path={`${ROLE_HOME[role]}/*`} element={<RoleLandingPage />} />
              </Route>
            ))}
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
