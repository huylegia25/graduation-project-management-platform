import { authSession } from '../auth/sessionManager'
import type { ApiResult } from '../auth/authTypes'

/** Contracts mirrored from apps/api/src/administration. */
export interface UniversityRecord {
  id: string
  code: string
  name: string
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface UserRecord {
  id: string
  email: string
  fullName: string
  role: 'PLATFORM_ADMIN' | 'UNIVERSITY_ADMIN' | 'LECTURER' | 'STUDENT'
  universityId: string | null
  isActive: boolean
  mustChangePassword: boolean
  lastLoginAt: string | null
  createdAt: string
}

export type TermStatus = 'PLANNED' | 'ACTIVE' | 'CLOSED'

export interface TermRecord {
  id: string
  code: string
  name: string
  startDate: string
  endDate: string
  status: TermStatus
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export type Query = Record<string, string | number | undefined>

const PREFIX = '/api/v1'

export function withQuery(path: string, query: Query = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

function isPage(value: unknown): value is Page<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as Page<unknown>).items) &&
    typeof (value as Page<unknown>).total === 'number'
  )
}

export async function getPage<T>(path: string, query: Query): Promise<ApiResult<Page<T>>> {
  const result = await authSession.request(`${PREFIX}${withQuery(path, query)}`, { method: 'GET' })
  if (!result.ok) return result
  return isPage(result.data)
    ? { ok: true, status: result.status, data: result.data as Page<T> }
    : { ok: false, kind: 'invalid-response' }
}

export async function getOne<T>(path: string): Promise<ApiResult<T>> {
  const result = await authSession.request(`${PREFIX}${path}`, { method: 'GET' })
  if (!result.ok) return result
  return typeof result.data === 'object' && result.data !== null
    ? { ok: true, status: result.status, data: result.data as T }
    : { ok: false, kind: 'invalid-response' }
}

/** Mutations are never replayed automatically. */
export async function mutate(
  method: 'POST' | 'PATCH' | 'PUT',
  path: string,
  body?: unknown,
): Promise<ApiResult<unknown>> {
  return authSession.request(`${PREFIX}${path}`, { method, body })
}

/** Contracts mirrored from apps/api/src/workflow. */
export interface CatalogComponent {
  key: string
  version: number
  displayName: string
  description: string | null
  settingsSchema: JsonSchema
}

export interface JsonSchema {
  type?: string
  enum?: unknown[]
  default?: unknown
  description?: string
  minimum?: number
  maximum?: number
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  required?: string[]
}

export type WorkflowStatus = 'DRAFT' | 'PUBLISHED' | 'SUPERSEDED'

export interface WorkflowComponentRecord {
  key: string
  definitionVersion: number
  displayName: string
  enabled: boolean
  settings: Record<string, unknown> | null
}

export interface WorkflowConfigurationRecord {
  id: string
  termId: string
  version: number
  status: WorkflowStatus
  publishedAt: string | null
  createdAt: string
  components: WorkflowComponentRecord[]
}

export interface TermWorkflowRecord {
  termId: string
  termStatus: TermStatus
  draft: WorkflowConfigurationRecord | null
  published: WorkflowConfigurationRecord | null
  history: { id: string; version: number; status: WorkflowStatus; publishedAt: string | null; createdAt: string }[]
}

export interface WorkflowComponentInput {
  key: string
  enabled: boolean
  settings: Record<string, unknown> | null
}

export const platformApi = {
  universities: (query: Query) => getPage<UniversityRecord>('/platform/universities', query),
  university: (id: string) => getOne<UniversityRecord>(`/platform/universities/${id}`),
  createUniversity: (body: unknown) => mutate('POST', '/platform/universities', body),
  renameUniversity: (id: string, name: string) =>
    mutate('PATCH', `/platform/universities/${id}`, { name }),
  setUniversityActive: (id: string, active: boolean) =>
    mutate('POST', `/platform/universities/${id}/${active ? 'activate' : 'deactivate'}`),
  admins: (id: string, query: Query) =>
    getPage<UserRecord>(`/platform/universities/${id}/admins`, query),
  createAdmin: (id: string, body: unknown) =>
    mutate('POST', `/platform/universities/${id}/admins`, body),
  updateAdmin: (userId: string, body: unknown) =>
    mutate('PATCH', `/platform/university-admins/${userId}`, body),
  setAdminActive: (userId: string, active: boolean) =>
    mutate('POST', `/platform/university-admins/${userId}/${active ? 'activate' : 'deactivate'}`),
  resetAdminPassword: (userId: string, newPassword: string) =>
    mutate('POST', `/platform/university-admins/${userId}/reset-password`, { newPassword }),
}

export const universityApi = {
  users: (query: Query) => getPage<UserRecord>('/admin/users', query),
  createUser: (body: unknown) => mutate('POST', '/admin/users', body),
  updateUser: (id: string, body: unknown) => mutate('PATCH', `/admin/users/${id}`, body),
  setUserActive: (id: string, active: boolean) =>
    mutate('POST', `/admin/users/${id}/${active ? 'activate' : 'deactivate'}`),
  resetUserPassword: (id: string, newPassword: string) =>
    mutate('POST', `/admin/users/${id}/reset-password`, { newPassword }),
  terms: (query: Query) => getPage<TermRecord>('/admin/terms', query),
  createTerm: (body: unknown) => mutate('POST', '/admin/terms', body),
  updateTerm: (id: string, body: unknown) => mutate('PATCH', `/admin/terms/${id}`, body),
  term: (id: string) => getOne<TermRecord>(`/admin/terms/${id}`),
  workflowCatalog: () => getOne<CatalogComponent[]>('/admin/workflow/catalog'),
  termWorkflow: (termId: string) => getOne<TermWorkflowRecord>(`/admin/terms/${termId}/workflow`),
  saveWorkflowDraft: (termId: string, components: WorkflowComponentInput[]) =>
    mutate('PUT', `/admin/terms/${termId}/workflow/draft`, { components }),
  publishWorkflow: (termId: string) => mutate('POST', `/admin/terms/${termId}/workflow/draft/publish`),
}
