const REQUEST_TIMEOUT_MS = 10_000

export type HttpResult<T> =
  | { kind: 'success'; status: number; data: T }
  | { kind: 'http-error'; status: number; data: unknown }
  | { kind: 'network-error' }

/** Returns the configured API base URL without a trailing slash, if any. */
export function getApiBaseUrl(): string | undefined {
  const value = import.meta.env.VITE_API_BASE_URL?.trim()
  return value ? value.replace(/\/+$/, '') : undefined
}

/** Performs a GET request against the API and never throws. */
export async function getJson<T>(
  path: string,
  signal?: AbortSignal,
): Promise<HttpResult<T>> {
  const baseUrl = getApiBaseUrl()
  if (!baseUrl) {
    return { kind: 'network-error' }
  }

  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { Accept: 'application/json' },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    const data: unknown = await response.json().catch(() => null)

    return response.ok
      ? { kind: 'success', status: response.status, data: data as T }
      : { kind: 'http-error', status: response.status, data }
  } catch {
    return { kind: 'network-error' }
  }
}
