import { getApiBaseUrl } from '../../shared/api/http'
import {
  parseAuthenticatedUser,
  parseErrorBody,
  parseLoginResponse,
  parseTokenPair,
  type ApiResult,
  type AuthenticatedUser,
  type LoginResponse,
  type TokenPair,
} from './authTypes'

const REQUEST_TIMEOUT_MS = 10_000
const TRANSFER_TIMEOUT_MS = 120_000
const AUTH_PREFIX = '/api/v1/auth'

export interface RequestOptions {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT'
  /** Access token sent as a Bearer credential. */
  accessToken?: string
  body?: unknown
  rawBody?: Blob
  responseType?: 'json' | 'blob'
}

export interface AuthApiOptions {
  fetchImpl?: typeof fetch
  baseUrl?: () => string | undefined
}

export interface AuthApi {
  /** Low-level request for authenticated feature APIs; never throws and never logs. */
  send(path: string, options: RequestOptions): Promise<ApiResult<unknown>>
  login(email: string, password: string): Promise<ApiResult<LoginResponse>>
  refresh(refreshToken: string): Promise<ApiResult<TokenPair>>
  logout(refreshToken: string): Promise<ApiResult<null>>
  logoutAll(accessToken: string): Promise<ApiResult<null>>
  me(accessToken: string): Promise<ApiResult<AuthenticatedUser>>
  changePassword(
    accessToken: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<ApiResult<null>>
}

/** Success is an exact status: a proxy or protection page answering 2xx must not count. */
function validate<T>(
  result: ApiResult<unknown>,
  parse: (value: unknown) => T | null,
): ApiResult<T> {
  if (!result.ok) return result
  const data = result.status === 200 ? parse(result.data) : null
  return data === null
    ? { ok: false, kind: 'invalid-response' }
    : { ok: true, status: result.status, data }
}

function expectNoContent(result: ApiResult<unknown>): ApiResult<null> {
  if (!result.ok) return result
  return result.status === 204
    ? { ok: true, status: 204, data: null }
    : { ok: false, kind: 'invalid-response' }
}

export function createAuthApi(options: AuthApiOptions = {}): AuthApi {
  const baseUrlOf = options.baseUrl ?? getApiBaseUrl

  async function send(
    path: string,
    request: RequestOptions,
  ): Promise<ApiResult<unknown>> {
    const baseUrl = baseUrlOf()
    if (!baseUrl) return { ok: false, kind: 'network' }

    const headers: Record<string, string> = { Accept: 'application/json' }
    if (request.accessToken) {
      headers.Authorization = `Bearer ${request.accessToken}`
    }
    if (request.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    if (request.rawBody !== undefined) {
      headers['Content-Type'] = 'application/octet-stream'
    }
    const transfer = request.rawBody !== undefined || request.responseType === 'blob'

    try {
      const response = await (options.fetchImpl ?? fetch)(`${baseUrl}${path}`, {
        method: request.method,
        headers,
        body:
          request.rawBody ??
          (request.body === undefined ? undefined : JSON.stringify(request.body)),
        cache: 'no-store',
        credentials: 'omit',
        signal: AbortSignal.timeout(transfer ? TRANSFER_TIMEOUT_MS : REQUEST_TIMEOUT_MS),
      })
      const data: unknown =
        response.status === 204
          ? null
          : response.ok && request.responseType === 'blob'
            ? await response.blob()
            : await response.json().catch(() => null)
      return response.ok
        ? { ok: true, status: response.status, data }
        : { ok: false, ...parseErrorBody(response.status, data) }
    } catch {
      return { ok: false, kind: 'network' }
    }
  }

  return {
    send,
    async login(email, password) {
      return validate(
        await send(`${AUTH_PREFIX}/login`, {
          method: 'POST',
          body: { email, password },
        }),
        parseLoginResponse,
      )
    },
    async refresh(refreshToken) {
      return validate(
        await send(`${AUTH_PREFIX}/refresh`, {
          method: 'POST',
          body: { refreshToken },
        }),
        parseTokenPair,
      )
    },
    async logout(refreshToken) {
      return expectNoContent(
        await send(`${AUTH_PREFIX}/logout`, {
          method: 'POST',
          body: { refreshToken },
        }),
      )
    },
    async logoutAll(accessToken) {
      return expectNoContent(
        await send(`${AUTH_PREFIX}/logout-all`, { method: 'POST', accessToken }),
      )
    },
    async me(accessToken) {
      return validate(
        await send(`${AUTH_PREFIX}/me`, { method: 'GET', accessToken }),
        parseAuthenticatedUser,
      )
    },
    async changePassword(accessToken, currentPassword, newPassword) {
      return expectNoContent(
        await send(`${AUTH_PREFIX}/change-password`, {
          method: 'POST',
          accessToken,
          body: { currentPassword, newPassword },
        }),
      )
    },
  }
}
