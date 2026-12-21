import type { ApiResult } from '../auth/authTypes'
import { getOne, getPage, mutate, type Page, type Query } from '../admin/adminApi'

/** Contracts mirrored from apps/api/src/projects. */
export type RegistrationStatus = 'PENDING' | 'REVISION_REQUESTED' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN'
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
  termExpired?: boolean
  canWithdraw: boolean
  canRespond: boolean
  allMembersConfirmed: boolean
  members: {
    id: string
    fullName: string
    email: string
    status: 'PENDING' | 'CONFIRMED' | 'DECLINED'
    isRepresentative: boolean
  }[]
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
  students: { id: string; fullName: string; email: string }[]
  graduated: boolean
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
  readOnly: boolean
  canCancel: boolean
  cancellation: {
    reason: string
    cancelledAt: string
    cancelledBy: { id: string; fullName: string } | null
  } | null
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
  withdraw: (id: string, body: unknown) => mutate('POST', `/registrations/${id}/withdraw`, body),
  respond: (id: string, body: unknown) => mutate('POST', `/registrations/${id}/respond`, body),
}

export const projectsApi = {
  list: (query: Query): Promise<ApiResult<Page<ProjectRecord>>> => getPage<ProjectRecord>('/projects', query),
  get: (id: string) => getOne<ProjectDetail>(`/projects/${id}`),
  create: (body: unknown) => mutate('POST', '/projects', body),
  cancel: (id: string, body: unknown) => mutate('POST', `/projects/${id}/cancel`, body),
}

const CODE_TEXT: Record<string, string> = {
  COMPLETION_REQUIREMENTS_NOT_MET: 'The completion requirements of this project are not all met yet.',
  CONFIRMATION_NOT_REQUIRED: 'Confirmation is not required by this project workflow.',
  CONFIRMATION_ALREADY_RECORDED: 'You have already confirmed completion.',
  WORKFLOW_NOT_PUBLISHED: 'No workflow configuration is published for this term yet.',
  TERM_CLOSED: 'This academic term is closed.',
  TERM_EXPIRED: 'This academic term has ended.',
  REGISTRATION_NOT_AVAILABLE: 'Online topic registration is not enabled for this term.',
  DIRECT_CREATION_NOT_ALLOWED:
    'Projects cannot be created directly while online topic registration is enabled for this term.',
  STUDENT_ALREADY_HAS_PROJECT: 'This student already has an active project.',
  OPEN_REGISTRATION_EXISTS: 'This student already has an open registration.',
  REGISTRATION_NOT_REVIEWABLE: 'This registration can no longer be changed this way. Reload the list.',
  REGISTRATION_NOT_WITHDRAWABLE: 'This registration can no longer be withdrawn. Reload the list.',
  MEMBER_RESPONSE_NOT_ALLOWED: 'You cannot respond to this registration at the moment.',
  MEMBERS_NOT_CONFIRMED: 'Every group member must confirm participation before approval.',
  STUDENT_GRADUATED: 'A student who already completed a graduation project cannot start or progress another one (history stays readable).',
  PROJECT_NOT_CANCELLABLE: 'This project is already completed or cancelled and cannot be cancelled.',
  PROJECT_READ_ONLY: 'This project is read-only.',
  COMPONENT_DISABLED: 'This activity is not enabled in the workflow of this project.',
  REPORT_PERIOD_NOT_AVAILABLE: 'This reporting period has not started yet.',
  REPORT_PERIOD_CLOSED: 'The deadline of this period has passed and late submissions are not allowed.',
  REPORT_NOT_REVISABLE: 'This report was already submitted. Reload the list.',
  SUBMISSION_NOT_REVIEWABLE: 'This submission was already reviewed. Reload the list.',
  DOCUMENT_UPLOAD_NOT_ALLOWED:
    'A new version can only be uploaded when none exists yet or the lecturer requested a revision.',
  STORAGE_NOT_CONFIGURED: 'File storage is not configured on this server.',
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
    case 413:
      return 'The file is larger than the maximum size allowed for this project or deployment (see the limit shown above).'
    case 415:
      return 'The file type or content is not allowed for this project.'
    case 409:
      return 'The request conflicts with the current state. Reload and try again.'
    default:
      return 'The request failed. Try again later.'
  }
}
