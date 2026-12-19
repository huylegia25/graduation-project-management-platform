import type { UserRole } from './authTypes'

export const ROUTES = {
  login: '/login',
  changePassword: '/change-password',
  forbidden: '/forbidden',
  status: '/status',
  platformUniversities: '/platform/universities',
  universityUsers: '/university/users',
  universityTerms: '/university/terms',
  universityTermWorkflow: '/university/terms/:termId/workflow',
  universityRegistrations: '/university/registrations',
  universityProjects: '/university/projects',
  lecturerRegistrations: '/lecturer/registrations',
  lecturerProjects: '/lecturer/projects',
  studentRegistrations: '/student/registrations',
  studentProjects: '/student/projects',
} as const

/** Landing path per role. Client-side routing only; the backend authorizes every request. */
export const ROLE_HOME: Record<UserRole, string> = {
  PLATFORM_ADMIN: '/platform',
  UNIVERSITY_ADMIN: '/university',
  LECTURER: '/lecturer',
  STUDENT: '/student',
}

export const ROLE_LABEL: Record<UserRole, string> = {
  PLATFORM_ADMIN: 'Platform Administrator',
  UNIVERSITY_ADMIN: 'University Administrator',
  LECTURER: 'Lecturer',
  STUDENT: 'Student',
}

/**
 * Accepts only an in-app path of a role area that the user may enter. Anything
 * else (external URLs, protocol-relative paths, other roles, auth pages) is
 * ignored so a crafted return value can neither leave the site nor loop.
 */
export function safeReturnPath(value: unknown, role: UserRole): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) {
    return null
  }
  if (value.includes('\\') || value.includes('://')) return null
  const area = ROLE_HOME[role]
  return value === area || value.startsWith(`${area}/`) ? value : null
}
