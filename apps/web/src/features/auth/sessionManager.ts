import { createAuthApi, type AuthApi } from './authApi'
import {
  PASSWORD_CHANGE_REQUIRED,
  parseAuthenticatedUser,
  type ApiResult,
  type AuthenticatedUser,
  type LogoutOutcome,
  type SessionState,
} from './authTypes'

const AUTH_PREFIX = '/api/v1/auth'
const UNAUTHENTICATED = { ok: false, kind: 'unauthenticated' } as const

export interface AuthorizedRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT'
  body?: unknown
  rawBody?: Blob
  responseType?: 'json' | 'blob'
  /**
   * Whether the request may be sent once more after a 401 and a refresh. Defaults
   * to true for GET only. Set it explicitly (and only for idempotent operations
   * whose body is a plain value) to replay a POST.
   */
  replayable?: boolean
}

export interface SessionManager {
  getState(): SessionState
  subscribe(listener: (state: SessionState) => void): () => void
  login(email: string, password: string): Promise<ApiResult<AuthenticatedUser>>
  /** Reloads the identity from the server (the authoritative source of role and restrictions). */
  loadIdentity(): Promise<ApiResult<AuthenticatedUser>>
  /** Authorized request with a single-flight refresh and at most one retry. */
  request(path: string, options: AuthorizedRequest): Promise<ApiResult<unknown>>
  /** On success every session is revoked and the user must sign in again. */
  changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<ApiResult<null>>
  /** Always signs out locally; reports whether the server confirmed revocation. */
  logout(): Promise<LogoutOutcome>
  /** Clears the local session only after the server confirmed revocation of all sessions. */
  logoutAll(): Promise<ApiResult<null>>
}

interface Tokens {
  accessToken: string
  refreshToken: string
}

interface RefreshOutcome {
  recovered: boolean
  /** Set when a refresh completed after the session ended and its new token was revoked. */
  orphanRevoked: boolean | null
}

interface RefreshFlight {
  generation: number
  promise: Promise<RefreshOutcome>
}

/**
 * Tokens live only in this closure (never in storage, cookies or the URL).
 * `generation` identifies the current session: every sign-out, login and
 * password change bumps it, and an asynchronous result produced under an older
 * generation is discarded instead of restoring or changing the session.
 */
export function createSessionManager(api: AuthApi): SessionManager {
  let state: SessionState = { status: 'anonymous' }
  let tokens: Tokens | null = null
  let generation = 0
  let loginSequence = 0
  // Ordering of identity loads and of restriction marks within one generation.
  let identitySequence = 0
  let restrictionVersion = 0
  let flight: RefreshFlight | null = null
  const listeners = new Set<(state: SessionState) => void>()

  function setState(next: SessionState): void {
    state = next
    for (const listener of [...listeners]) listener(state)
  }

  function stateFor(user: AuthenticatedUser): SessionState {
    return user.mustChangePassword
      ? { status: 'password-change-required', user }
      : { status: 'authenticated', user }
  }

  function clearSession(): void {
    generation += 1
    tokens = null
    flight = null
    if (state.status !== 'anonymous') setState({ status: 'anonymous' })
  }

  function refreshOnce(): Promise<RefreshOutcome> {
    if (flight && flight.generation === generation) return flight.promise
    const startGeneration = generation
    const current = tokens
    if (!current) {
      return Promise.resolve({ recovered: false, orphanRevoked: null })
    }

    const promise = (async (): Promise<RefreshOutcome> => {
      const result = await api.refresh(current.refreshToken)
      if (generation !== startGeneration) {
        // The session ended while refreshing: do not restore it, revoke the new token.
        if (!result.ok) {
          // A rejected refresh issued nothing; a network, malformed or 5xx
          // outcome may have rotated the token without us seeing the new one.
          const rejected = result.kind === 'http' && result.status < 500
          return { recovered: false, orphanRevoked: rejected ? null : false }
        }
        const revoked = await api.logout(result.data.refreshToken)
        return { recovered: false, orphanRevoked: revoked.ok }
      }
      if (!result.ok) {
        // Any failure may have consumed the rotating token: fail closed.
        clearSession()
        return { recovered: false, orphanRevoked: null }
      }
      tokens = {
        accessToken: result.data.accessToken,
        refreshToken: result.data.refreshToken,
      }
      return { recovered: true, orphanRevoked: null }
    })().finally(() => {
      if (flight?.promise === promise) flight = null
    })
    flight = { generation: startGeneration, promise }
    return promise
  }

  function markPasswordChangeRequired(startGeneration: number): void {
    if (generation !== startGeneration || state.status !== 'authenticated') {
      return
    }
    restrictionVersion += 1
    setState({
      status: 'password-change-required',
      user: { ...state.user, mustChangePassword: true },
    })
  }

  async function request(
    path: string,
    options: AuthorizedRequest,
  ): Promise<ApiResult<unknown>> {
    const startGeneration = generation
    const used = tokens
    if (!used) return UNAUTHENTICATED

    const { replayable, ...wire } = options
    let result = await api.send(path, { ...wire, accessToken: used.accessToken })
    if (generation !== startGeneration) return UNAUTHENTICATED

    if (!result.ok && result.kind === 'http' && result.status === 401) {
      let next = tokens
      // A concurrent request may already have refreshed: reuse its token pair.
      if (next && next.accessToken === used.accessToken) {
        const outcome = await refreshOnce()
        if (!outcome.recovered) return UNAUTHENTICATED
        next = tokens
      }
      if (!next || generation !== startGeneration) return UNAUTHENTICATED
      // The session is recovered, but only an explicitly replayable request is
      // sent again; otherwise the caller receives the 401 and decides.
      if (!(replayable ?? options.method === 'GET')) return result
      // The single retry: a second 401 is returned, never refreshed again.
      result = await api.send(path, { ...wire, accessToken: next.accessToken })
      if (generation !== startGeneration) return UNAUTHENTICATED
    }

    if (
      !result.ok &&
      result.kind === 'http' &&
      result.status === 403 &&
      result.code === PASSWORD_CHANGE_REQUIRED
    ) {
      markPasswordChangeRequired(startGeneration)
    }
    return result
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    async login(email, password) {
      const sequence = (loginSequence += 1)
      const startGeneration = generation
      const result = await api.login(email, password)
      if (!result.ok) return result

      if (sequence !== loginSequence || generation !== startGeneration) {
        // Superseded by a later login or a sign-out: discard and revoke the new session.
        void api.logout(result.data.refreshToken)
        return UNAUTHENTICATED
      }
      const previous = tokens
      generation += 1
      flight = null
      tokens = {
        accessToken: result.data.accessToken,
        refreshToken: result.data.refreshToken,
      }
      setState(stateFor(result.data.user))
      if (previous) void api.logout(previous.refreshToken)
      return { ok: true, status: result.status, data: result.data.user }
    },

    async loadIdentity() {
      const startGeneration = generation
      const sequence = (identitySequence += 1)
      const restriction = restrictionVersion
      const result = await request(`${AUTH_PREFIX}/me`, { method: 'GET' })
      if (!result.ok) return result
      const user = result.status === 200 ? parseAuthenticatedUser(result.data) : null
      if (!user) return { ok: false, kind: 'invalid-response' }
      if (generation !== startGeneration) return UNAUTHENTICATED
      if (sequence !== identitySequence || restriction !== restrictionVersion) {
        // A newer load or a newer restriction signal supersedes this older snapshot.
        return state.status === 'anonymous'
          ? UNAUTHENTICATED
          : { ok: true, status: result.status, data: state.user }
      }
      setState(stateFor(user))
      return { ok: true, status: result.status, data: user }
    },

    request,

    async changePassword(currentPassword, newPassword) {
      const startGeneration = generation
      const current = tokens
      if (!current) return UNAUTHENTICATED
      // No automatic refresh: a failed password change must not trigger token rotation.
      const result = await api.changePassword(
        current.accessToken,
        currentPassword,
        newPassword,
      )
      if (result.ok && generation === startGeneration) clearSession()
      return result
    },

    async logout() {
      const current = tokens
      const inFlight = flight && flight.generation === generation ? flight : null
      clearSession()
      if (!current) {
        return { localSignOut: true, serverRevocation: 'not-applicable' }
      }
      const refresh = inFlight ? await inFlight.promise : null
      const result = await api.logout(current.refreshToken)
      const confirmed = result.ok && refresh?.orphanRevoked !== false
      return {
        localSignOut: true,
        serverRevocation: confirmed ? 'acknowledged' : 'unconfirmed',
      }
    },

    async logoutAll() {
      const startGeneration = generation
      // Revoking every session is idempotent and has no body, so a replay is safe.
      const result = await request(`${AUTH_PREFIX}/logout-all`, {
        method: 'POST',
        replayable: true,
      })
      if (!result.ok) return result
      if (result.status !== 204) return { ok: false, kind: 'invalid-response' }
      if (generation === startGeneration) clearSession()
      return { ok: true, status: result.status, data: null }
    },
  }
}

/** The application-wide session; one instance means one refresh flight. */
export const authSession = createSessionManager(createAuthApi())
