import { Route, Routes } from 'react-router'
import { ChangePasswordPage } from '../features/auth/ChangePasswordPage'
import { LoginPage } from '../features/auth/LoginPage'
import { ROLE_HOME, ROUTES } from '../features/auth/roles'
import { PlatformStatusPage } from '../features/platform-status/PlatformStatusPage'
import { UniversitiesPage } from '../features/admin/UniversitiesPage'
import { UsersPage } from '../features/admin/UsersPage'
import { TermsPage } from '../features/admin/TermsPage'
import { TermWorkflowPage } from '../features/admin/TermWorkflowPage'
import { ProjectsPage } from '../features/projects/ProjectsPage'
import { RegistrationsPage } from '../features/projects/RegistrationsPage'
import { DashboardPage } from '../features/dashboard/DashboardPage'
import { AppShell } from './AppShell'
import { ForbiddenPage, NotFoundPage } from './pages'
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
                <Route path={`${ROLE_HOME[role]}/*`} element={<DashboardPage />} />
                {role === 'PLATFORM_ADMIN' && (
                  <Route path={ROUTES.platformUniversities} element={<UniversitiesPage />} />
                )}
                {role === 'UNIVERSITY_ADMIN' && (
                  <>
                    <Route path={ROUTES.universityUsers} element={<UsersPage />} />
                    <Route path={ROUTES.universityTerms} element={<TermsPage />} />
                    <Route path={ROUTES.universityTermWorkflow} element={<TermWorkflowPage />} />
                    <Route path={ROUTES.universityRegistrations} element={<RegistrationsPage />} />
                    <Route path={ROUTES.universityProjects} element={<ProjectsPage />} />
                  </>
                )}
                {role === 'LECTURER' && (
                  <>
                    <Route path={ROUTES.lecturerRegistrations} element={<RegistrationsPage />} />
                    <Route path={ROUTES.lecturerProjects} element={<ProjectsPage />} />
                  </>
                )}
                {role === 'STUDENT' && (
                  <>
                    <Route path={ROUTES.studentRegistrations} element={<RegistrationsPage />} />
                    <Route path={ROUTES.studentProjects} element={<ProjectsPage />} />
                  </>
                )}
              </Route>
            ))}
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
