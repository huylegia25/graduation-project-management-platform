import type { ApiResult } from '../auth/authTypes'
import { getOne, getPage, mutate, type Page, type Query } from '../admin/adminApi'

/** Contracts mirrored from apps/api/src/projects. */
export type RegistrationStatus = 'PENDING' | 'REVISION_REQUESTED' | 'APPROVED' | 'REJECTED'
export type ProjectStatus = 'IN_PROGRESS' | 'UNDER_REVIEW' | 'COMPLETED' | 'CANCELLED'
export type ReviewDecision = 'APPROVE' | 'REJECT' | 'REQUEST_REVISION'

export interface TopicRules {
  enabled: boolean
  lecturerApprovalRequired: boolean
  requireLecturerPreference: boolean
}

export interface RegistrationRecord {
  id: string
  term: { id: string; code: string; name: string; status: string }
  student: { id: string; fullName: string; email: string }
  preferredLecturer: { id: string; fullName: string } | null
  title: string
  description: string
  status: RegistrationStatus
  projectId: string | null
  workflowVersion: number
  workflowStatus: string
  rules: TopicRules
  canReview: boolean
  createdAt: string
  updatedAt: string
}

export interface RegistrationEvent {
  id: string
  type: string
  comment: string | null
  title: string | null
  description: string | null
  actor: { id: string; fullName: string }
  createdAt: string
}

export interface RegistrationDetail extends RegistrationRecord {
  events: RegistrationEvent[]
}

export interface RegistrationOptions {
  terms: {
    id: string
    code: string
    name: string
    available: boolean
    workflowVersion: number | null
    requireLecturerPreference: boolean
  }[]
  lecturers: { id: string; fullName: string }[]
}

export interface ProjectRecord {
  id: string
  title: string
  description: string | null
  status: ProjectStatus
  source: 'ONLINE_REGISTRATION' | 'ADMIN_CREATED'
  term: { id: string; code: string; name: string; status: string }
  students: { id: string; fullName: string; email: string }[]
  supervisors: { id: string; fullName: string; email: string }[]
  workflowVersion: number | null
  createdAt: string
}

export interface SnapshotComponent {
  key: string
  definitionVersion: number
  enabled: boolean
  settings: unknown
}

export interface ProjectDetail extends ProjectRecord {
  workflowSnapshot: {
    sourceConfigurationId: string
    configurationVersion: number
    configurationPublishedAt: string
    createdAt: string
    components: SnapshotComponent[]
  } | null
}

export const registrationsApi = {
  options: () => getOne<RegistrationOptions>('/registrations/options'),
  list: (query: Query) => getPage<RegistrationRecord>('/registrations', query),
  get: (id: string) => getOne<RegistrationDetail>(`/registrations/${id}`),
  submit: (body: unknown) => mutate('POST', '/registrations', body),
  resubmit: (id: string, body: unknown) => mutate('POST', `/registrations/${id}/resubmit`, body),
  review: (id: string, body: unknown) => mutate('POST', `/registrations/${id}/review`, body),
}

export const projectsApi = {
  list: (query: Query): Promise<ApiResult<Page<ProjectRecord>>> => getPage<ProjectRecord>('/projects', query),
  get: (id: string) => getOne<ProjectDetail>(`/projects/${id}`),
  create: (body: unknown) => mutate('POST', '/projects', body),
}

const CODE_TEXT: Record<string, string> = {
  WORKFLOW_NOT_PUBLISHED: 'No workflow configuration is published for this term yet.',
  TERM_CLOSED: 'This academic term is closed.',
  REGISTRATION_NOT_AVAILABLE: 'Online topic registration is not enabled for this term.',
  DIRECT_CREATION_NOT_ALLOWED:
    'Projects cannot be created directly while online topic registration is enabled for this term.',
  STUDENT_ALREADY_HAS_PROJECT: 'This student already has a project in the term.',
  OPEN_REGISTRATION_EXISTS: 'This student already has an open registration in the term.',
  REGISTRATION_NOT_REVIEWABLE: 'This registration can no longer be changed this way. Reload the list.',
}

/** Safe, user-facing text for a failed registration or project request. */
export function describeProjectFailure(result: Extract<ApiResult<unknown>, { ok: false }>): string {
  if (result.kind === 'network') return 'The server could not be reached. Try again.'
  if (result.kind === 'unauthenticated') return 'Your session has ended. Sign in again.'
  if (result.kind === 'invalid-response') return 'The server returned an unexpected response.'
  if (result.code && CODE_TEXT[result.code]) return CODE_TEXT[result.code]
  switch (result.status) {
    case 400:
      return 'Some values are invalid. Check the form and try again.'
    case 403:
      return 'You are not allowed to do this.'
    case 404:
      return 'The record was not found.'
    case 409:
      return 'The request conflicts with the current state. Reload and try again.'
    default:
      return 'The request failed. Try again later.'
  }
}
