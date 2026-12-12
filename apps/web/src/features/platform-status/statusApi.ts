import { getApiBaseUrl, getJson } from '../../shared/api/http'

export type ApiStatus = 'ok' | 'unreachable' | 'not_configured'

export type DatabaseStatus =
  | 'ok'
  | 'unavailable'
  | 'not_configured'
  | 'disabled'
  | 'unknown'

export interface PlatformStatus {
  api: ApiStatus
  database: DatabaseStatus
}

interface ApiHealthResponse {
  status: 'ok'
}

interface DatabaseHealthResponse {
  status?: string
}

const DATABASE_ERROR_STATUSES: readonly DatabaseStatus[] = [
  'unavailable',
  'not_configured',
  'disabled',
]

function toDatabaseErrorStatus(data: unknown): DatabaseStatus {
  const status = (data as DatabaseHealthResponse | null)?.status
  return DATABASE_ERROR_STATUSES.find((value) => value === status) ?? 'unavailable'
}

/**
 * Checks the API first. The database is only checked when the API is
 * reachable, so an API outage is never reported as a database outage.
 */
export async function fetchPlatformStatus(
  signal?: AbortSignal,
): Promise<PlatformStatus> {
  if (!getApiBaseUrl()) {
    return { api: 'not_configured', database: 'unknown' }
  }

  const health = await getJson<ApiHealthResponse>('/api/v1/health', signal)
  if (health.kind !== 'success' || health.data?.status !== 'ok') {
    return { api: 'unreachable', database: 'unknown' }
  }

  const database = await getJson<DatabaseHealthResponse>(
    '/api/v1/health/db',
    signal,
  )
  if (database.kind === 'success') {
    return { api: 'ok', database: 'ok' }
  }
  if (database.kind === 'http-error' && database.status === 503) {
    return { api: 'ok', database: toDatabaseErrorStatus(database.data) }
  }
  return { api: 'ok', database: 'unavailable' }
}
