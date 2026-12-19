import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthApi } from './authApi'
import { createSessionManager } from './sessionManager'
import type {
  ApiResult,
  AuthenticatedUser,
  LoginResponse,
  TokenPair,
} from './authTypes'

const USER: AuthenticatedUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.test',
  fullName: 'Synthetic User',
  role: 'LECTURER',
  universityId: '00000000-0000-4000-8000-000000000002',
  mustChangePassword: false,
}

function pair(n: number): TokenPair {
  return {
    accessToken: `access-${n}`,
    refreshToken: `refresh-${n}`,
    tokenType: 'Bearer',
    expiresIn: 900,
  }
}

function loginOf(n: number, user = USER): LoginResponse {
  return { ...pair(n), user }
}

function ok<T>(data: T, status = 200): ApiResult<T> {
  return { ok: true, status, data }
}

function http(status: number, code?: string): ApiResult<never> {
  return { ok: false, kind: 'http', status, ...(code ? { code } : {}) }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function createFakeApi() {
  const api = {
    send: vi.fn<AuthApi['send']>(),
    login: vi.fn<AuthApi['login']>(),
    refresh: vi.fn<AuthApi['refresh']>(),
    logout: vi.fn<AuthApi['logout']>(async () => ok(null, 204)),
    logoutAll: vi.fn<AuthApi['logoutAll']>(),
    me: vi.fn<AuthApi['me']>(),
    changePassword: vi.fn<AuthApi['changePassword']>(),
  }
  return api satisfies AuthApi
}

async function signedIn(user = USER) {
  const api = createFakeApi()
  api.login.mockResolvedValueOnce(ok(loginOf(1, user)))
  const session = createSessionManager(api)
  await session.login('user@example.test', 'synthetic-password')
  return { api, session }
}

const GET = { method: 'GET' } as const

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('login and identity', () => {
  it('moves to authenticated on a successful login', async () => {
    const { session } = await signedIn()
    expect(session.getState()).toEqual({ status: 'authenticated', user: USER })
  })

  it('stays anonymous when login fails', async () => {
    const api = createFakeApi()
    api.login.mockResolvedValueOnce(http(401))
    const session = createSessionManager(api)

    const result = await session.login('user@example.test', 'wrong')
    expect(result).toMatchObject({ ok: false, status: 401 })
    expect(session.getState()).toEqual({ status: 'anonymous' })
    expect(await session.request('/x', GET)).toEqual({
      ok: false,
      kind: 'unauthenticated',
    })
  })

  it('enters password-change-required when the user must change the password', async () => {
    const { session } = await signedIn({ ...USER, mustChangePassword: true })
    expect(session.getState().status).toBe('password-change-required')
  })

  it('loads the identity from the server and applies its restrictions', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValueOnce(ok({ ...USER, mustChangePassword: true }))

    const result = await session.loadIdentity()
    expect(result.ok).toBe(true)
    expect(session.getState()).toEqual({
      status: 'password-change-required',
      user: { ...USER, mustChangePassword: true },
    })
    expect(api.send).toHaveBeenCalledWith('/api/v1/auth/me', {
      method: 'GET',
      accessToken: 'access-1',
    })
  })

  it('rejects an invalid identity payload without changing the session', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValueOnce(ok({ ...USER, role: 'ROOT' }))

    expect(await session.loadIdentity()).toEqual({
      ok: false,
      kind: 'invalid-response',
    })
    expect(session.getState().status).toBe('authenticated')
  })

  it('notifies subscribers of state changes', async () => {
    const api = createFakeApi()
    api.login.mockResolvedValueOnce(ok(loginOf(1)))
    const session = createSessionManager(api)
    const listener = vi.fn()
    const unsubscribe = session.subscribe(listener)

    await session.login('a@example.test', 'x')
    await session.logout()
    unsubscribe()
    await session.logout()

    expect(listener.mock.calls.map(([s]) => s.status)).toEqual([
      'authenticated',
      'anonymous',
    ])
  })
})

describe('refresh', () => {
  it('replaces the token pair after a successful refresh and retries once', async () => {
    const { api, session } = await signedIn()
    api.send
      .mockResolvedValueOnce(http(401))
      .mockResolvedValueOnce(ok({ value: 1 }))
      .mockResolvedValueOnce(ok({ value: 2 }))
    api.refresh.mockResolvedValueOnce(ok(pair(2)))

    expect(await session.request('/data', GET)).toMatchObject({ ok: true })
    expect(api.refresh).toHaveBeenCalledWith('refresh-1')
    expect(api.send.mock.calls[1][1].accessToken).toBe('access-2')

    await session.request('/data', GET)
    expect(api.send.mock.calls[2][1].accessToken).toBe('access-2')
    expect(api.refresh).toHaveBeenCalledTimes(1)
  })

  it('shares one refresh between concurrent requests', async () => {
    const { api, session } = await signedIn()
    const refresh = deferred<ApiResult<TokenPair>>()
    api.refresh.mockReturnValueOnce(refresh.promise)
    api.send.mockImplementation(async (_path, options) =>
      options.accessToken === 'access-1' ? http(401) : ok({ done: true }),
    )

    const requests = [
      session.request('/a', GET),
      session.request('/b', GET),
      session.request('/c', GET),
    ]
    await vi.waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1))
    refresh.resolve(ok(pair(2)))
    const results = await Promise.all(requests)

    expect(results.every((r) => r.ok)).toBe(true)
    expect(api.refresh).toHaveBeenCalledTimes(1)
  })

  it('reuses a token pair refreshed by another request instead of refreshing again', async () => {
    const { api, session } = await signedIn()
    const late = deferred<ApiResult<unknown>>()
    api.send.mockImplementation(async (path, options) => {
      if (path === '/late' && options.accessToken === 'access-1') {
        return late.promise
      }
      return options.accessToken === 'access-1' ? http(401) : ok({ ok: 1 })
    })
    api.refresh.mockResolvedValueOnce(ok(pair(2)))

    const slow = session.request('/late', GET)
    await session.request('/fast', GET)
    late.resolve(http(401))

    expect((await slow).ok).toBe(true)
    expect(api.refresh).toHaveBeenCalledTimes(1)
  })

  it('clears the session when refresh fails', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValueOnce(http(401))
    api.refresh.mockResolvedValueOnce(http(401))

    expect(await session.request('/data', GET)).toEqual({
      ok: false,
      kind: 'unauthenticated',
    })
    expect(session.getState()).toEqual({ status: 'anonymous' })
    expect(api.send).toHaveBeenCalledTimes(1)
  })

  it('clears the session when the refresh request fails on the network', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValueOnce(http(401))
    api.refresh.mockResolvedValueOnce({ ok: false, kind: 'network' })

    await session.request('/data', GET)
    expect(session.getState().status).toBe('anonymous')
  })

  it('retries at most once and does not refresh recursively', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValue(http(401))
    api.refresh.mockResolvedValueOnce(ok(pair(2)))

    const result = await session.request('/data', GET)
    expect(result).toMatchObject({ ok: false, kind: 'http', status: 401 })
    expect(api.send).toHaveBeenCalledTimes(2)
    expect(api.refresh).toHaveBeenCalledTimes(1)
  })

  it('does not refresh for login, logout or change-password failures', async () => {
    const { api, session } = await signedIn()
    api.changePassword.mockResolvedValueOnce(http(401))
    api.logout.mockResolvedValueOnce(http(401))
    api.login.mockResolvedValueOnce(http(401))

    await session.changePassword('old-password', 'new-password')
    await session.login('a@example.test', 'x')
    await session.logout()
    expect(api.refresh).not.toHaveBeenCalled()
  })
})

describe('403 handling', () => {
  it('does not treat an ordinary 403 as an expired token', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValueOnce(http(403))

    expect(await session.request('/data', GET)).toMatchObject({ status: 403 })
    expect(api.refresh).not.toHaveBeenCalled()
    expect(session.getState().status).toBe('authenticated')
  })

  it('handles PASSWORD_CHANGE_REQUIRED explicitly without refreshing', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValueOnce(http(403, 'PASSWORD_CHANGE_REQUIRED'))

    const result = await session.request('/data', GET)
    expect(result).toMatchObject({ status: 403, code: 'PASSWORD_CHANGE_REQUIRED' })
    expect(api.refresh).not.toHaveBeenCalled()
    expect(session.getState()).toMatchObject({
      status: 'password-change-required',
      user: { mustChangePassword: true },
    })
  })
})

describe('stale asynchronous results', () => {
  it('discards a request response that arrives after logout', async () => {
    const { api, session } = await signedIn()
    const pending = deferred<ApiResult<unknown>>()
    api.send.mockReturnValueOnce(pending.promise)

    const request = session.request('/data', GET)
    await session.logout()
    pending.resolve(ok({ secret: 'stale' }))

    expect(await request).toEqual({ ok: false, kind: 'unauthenticated' })
    expect(session.getState().status).toBe('anonymous')
  })

  it('discards a response from the previous session after a new login', async () => {
    const { api, session } = await signedIn()
    const pending = deferred<ApiResult<unknown>>()
    api.send.mockReturnValueOnce(pending.promise)

    const request = session.request('/data', GET)
    await session.logout()
    api.login.mockResolvedValueOnce(ok(loginOf(7)))
    await session.login('other@example.test', 'synthetic-password')
    pending.resolve(http(401))

    expect(await request).toEqual({ ok: false, kind: 'unauthenticated' })
    expect(api.refresh).not.toHaveBeenCalled()
    expect(session.getState().status).toBe('authenticated')
  })

  it('does not restore the session when logout happens while refresh is in flight', async () => {
    const { api, session } = await signedIn()
    const refresh = deferred<ApiResult<TokenPair>>()
    api.send.mockResolvedValueOnce(http(401))
    api.refresh.mockReturnValueOnce(refresh.promise)

    const request = session.request('/data', GET)
    await vi.waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1))
    const logout = session.logout()
    refresh.resolve(ok(pair(2)))

    expect(await request).toEqual({ ok: false, kind: 'unauthenticated' })
    expect(await logout).toEqual({
      localSignOut: true,
      serverRevocation: 'acknowledged',
    })
    expect(session.getState().status).toBe('anonymous')
    expect(api.logout).toHaveBeenCalledWith('refresh-2')
    expect(api.logout).toHaveBeenCalledWith('refresh-1')
    expect(await session.request('/data', GET)).toEqual({
      ok: false,
      kind: 'unauthenticated',
    })
  })

  it('reports failed revocation when the orphaned refreshed token cannot be revoked', async () => {
    const { api, session } = await signedIn()
    const refresh = deferred<ApiResult<TokenPair>>()
    api.send.mockResolvedValueOnce(http(401))
    api.refresh.mockReturnValueOnce(refresh.promise)
    api.logout.mockImplementation(async (token) =>
      token === 'refresh-2' ? { ok: false, kind: 'network' } : ok(null, 204),
    )

    const request = session.request('/data', GET)
    await vi.waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1))
    const logout = session.logout()
    refresh.resolve(ok(pair(2)))
    await request

    expect((await logout).serverRevocation).toBe('unconfirmed')
  })

  it.each([
    ['network failure', { ok: false, kind: 'network' } as const, 'unconfirmed'],
    [
      'malformed response',
      { ok: false, kind: 'invalid-response' } as const,
      'unconfirmed',
    ],
    ['server error', http(503), 'unconfirmed'],
    ['rejected refresh token', http(401), 'acknowledged'],
  ] as const)(
    'logout during a refresh that ends in %s never restores the session',
    async (_name, refreshResult, expected) => {
      const { api, session } = await signedIn()
      const refresh = deferred<ApiResult<TokenPair>>()
      api.send.mockResolvedValueOnce(http(401))
      api.refresh.mockReturnValueOnce(refresh.promise)

      const request = session.request('/data', GET)
      await vi.waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(1))
      const logout = session.logout()
      refresh.resolve(refreshResult)

      expect(await request).toEqual({ ok: false, kind: 'unauthenticated' })
      expect((await logout).serverRevocation).toBe(expected)
      expect(session.getState().status).toBe('anonymous')
      expect(api.logout).toHaveBeenCalledTimes(1)
      expect(api.logout).toHaveBeenCalledWith('refresh-1')
    },
  )

  it('discards a login that finished after logout and revokes its session', async () => {
    const api = createFakeApi()
    const login = deferred<ApiResult<LoginResponse>>()
    api.login.mockReturnValueOnce(login.promise)
    const session = createSessionManager(api)

    const pending = session.login('a@example.test', 'x')
    await session.logout()
    login.resolve(ok(loginOf(5)))

    expect(await pending).toEqual({ ok: false, kind: 'unauthenticated' })
    expect(session.getState().status).toBe('anonymous')
    expect(api.logout).toHaveBeenCalledWith('refresh-5')
  })

  it('lets the latest login win over an earlier slow login', async () => {
    const api = createFakeApi()
    const slow = deferred<ApiResult<LoginResponse>>()
    api.login
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(ok(loginOf(2, { ...USER, role: 'STUDENT' })))
    const session = createSessionManager(api)

    const first = session.login('a@example.test', 'x')
    await session.login('b@example.test', 'y')
    slow.resolve(ok(loginOf(1)))
    await first

    expect(session.getState()).toMatchObject({ user: { role: 'STUDENT' } })
    expect(api.logout).toHaveBeenCalledWith('refresh-1')
  })
})

describe('password change', () => {
  it('discards the session after a successful change', async () => {
    const { api, session } = await signedIn({ ...USER, mustChangePassword: true })
    api.changePassword.mockResolvedValueOnce(ok(null, 204))

    expect(await session.changePassword('old-password', 'new-password')).toMatchObject({
      ok: true,
    })
    expect(api.changePassword).toHaveBeenCalledWith(
      'access-1',
      'old-password',
      'new-password',
    )
    expect(session.getState()).toEqual({ status: 'anonymous' })
    expect(await session.request('/data', GET)).toEqual({
      ok: false,
      kind: 'unauthenticated',
    })
  })

  it('keeps the session when the change is rejected', async () => {
    const { api, session } = await signedIn()
    api.changePassword.mockResolvedValueOnce(http(403))

    expect(await session.changePassword('wrong', 'new-password')).toMatchObject({
      status: 403,
    })
    expect(session.getState().status).toBe('authenticated')
    expect(api.refresh).not.toHaveBeenCalled()
  })

  it('does not clear a newer session when a stale change completes', async () => {
    const { api, session } = await signedIn()
    const change = deferred<ApiResult<null>>()
    api.changePassword.mockReturnValueOnce(change.promise)

    const pending = session.changePassword('old-password', 'new-password')
    await session.logout()
    api.login.mockResolvedValueOnce(ok(loginOf(9)))
    await session.login('user@example.test', 'new-password')
    change.resolve(ok(null, 204))
    await pending

    expect(session.getState().status).toBe('authenticated')
  })
})

describe('logout and logout-all', () => {
  it('signs out locally and confirms server revocation', async () => {
    const { api, session } = await signedIn()

    expect(await session.logout()).toEqual({
      localSignOut: true,
      serverRevocation: 'acknowledged',
    })
    expect(api.logout).toHaveBeenCalledWith('refresh-1')
    expect(session.getState().status).toBe('anonymous')
  })

  it('signs out locally but reports unconfirmed revocation when the server call fails', async () => {
    const { api, session } = await signedIn()
    api.logout.mockResolvedValueOnce({ ok: false, kind: 'network' })

    expect(await session.logout()).toEqual({
      localSignOut: true,
      serverRevocation: 'unconfirmed',
    })
    expect(session.getState().status).toBe('anonymous')
  })

  it('does not call the server when nobody is signed in', async () => {
    const api = createFakeApi()
    const session = createSessionManager(api)

    expect(await session.logout()).toEqual({
      localSignOut: true,
      serverRevocation: 'not-applicable',
    })
    expect(api.logout).not.toHaveBeenCalled()
  })

  it('logout-all clears the session only after the server confirmed', async () => {
    const { api, session } = await signedIn({ ...USER, mustChangePassword: true })
    api.send.mockResolvedValueOnce(ok(null, 204))

    expect(await session.logoutAll()).toMatchObject({ ok: true })
    expect(api.send).toHaveBeenCalledWith('/api/v1/auth/logout-all', {
      method: 'POST',
      accessToken: 'access-1',
    })
    expect(session.getState().status).toBe('anonymous')
  })

  it('logout-all keeps the session when the server did not confirm', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValueOnce(http(503))

    expect(await session.logoutAll()).toMatchObject({ ok: false, status: 503 })
    expect(session.getState().status).toBe('authenticated')
  })
})

describe('replay policy', () => {
  it('refreshes but does not resend a POST that is not explicitly replayable', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValue(http(401))
    api.refresh.mockResolvedValueOnce(ok(pair(2)))

    const result = await session.request('/mutate', {
      method: 'POST',
      body: { value: 1 },
    })

    expect(result).toMatchObject({ ok: false, kind: 'http', status: 401 })
    expect(api.send).toHaveBeenCalledTimes(1)
    expect(api.refresh).toHaveBeenCalledTimes(1)
    expect(session.getState().status).toBe('authenticated')
  })

  it('resends an explicitly replayable POST exactly once', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValue(http(401))
    api.refresh.mockResolvedValueOnce(ok(pair(2)))

    await session.request('/idempotent', {
      method: 'POST',
      body: { value: 1 },
      replayable: true,
    })

    expect(api.send).toHaveBeenCalledTimes(2)
    expect(api.refresh).toHaveBeenCalledTimes(1)
  })

  it('does not resend a non-replayable POST that lost a refresh race either', async () => {
    const { api, session } = await signedIn()
    const late = deferred<ApiResult<unknown>>()
    api.send.mockImplementation(async (path, options) => {
      if (path === '/late' && options.accessToken === 'access-1') {
        return late.promise
      }
      return options.accessToken === 'access-1' ? http(401) : ok({})
    })
    api.refresh.mockResolvedValueOnce(ok(pair(2)))

    const slow = session.request('/late', { method: 'POST', body: {} })
    await session.request('/fast', GET)
    late.resolve(http(401))

    expect(await slow).toMatchObject({ status: 401 })
    expect(api.refresh).toHaveBeenCalledTimes(1)
    expect(
      api.send.mock.calls.filter(([path]) => path === '/late'),
    ).toHaveLength(1)
  })
})

describe('overlapping mutations', () => {
  it('does not resend an old user request under a different user session', async () => {
    const { api, session } = await signedIn()
    const pending = deferred<ApiResult<unknown>>()
    api.send.mockReturnValueOnce(pending.promise)

    const request = session.request('/data', GET)
    await session.logout()
    api.login.mockResolvedValueOnce(
      ok(loginOf(7, { ...USER, id: '00000000-0000-4000-8000-0000000000aa' })),
    )
    await session.login('other@example.test', 'synthetic-password')
    pending.resolve(http(401))

    expect(await request).toEqual({ ok: false, kind: 'unauthenticated' })
    expect(api.send).toHaveBeenCalledTimes(1)
  })

  it('cleanup of a superseded login never revokes the newer session', async () => {
    const api = createFakeApi()
    const slow = deferred<ApiResult<LoginResponse>>()
    api.login
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(ok(loginOf(2)))
    const session = createSessionManager(api)

    const first = session.login('a@example.test', 'x')
    await session.login('b@example.test', 'y')
    slow.resolve(ok(loginOf(1)))
    await first

    expect(api.logout.mock.calls).toEqual([['refresh-1']])
    expect(session.getState().status).toBe('authenticated')
  })

  it('a logout-all that completes first discards a login still in progress', async () => {
    const { api, session } = await signedIn()
    const login = deferred<ApiResult<LoginResponse>>()
    api.login.mockReturnValueOnce(login.promise)
    api.send.mockResolvedValueOnce(ok(null, 204))

    const pendingLogin = session.login('other@example.test', 'x')
    await session.logoutAll()
    login.resolve(ok(loginOf(4)))

    expect(await pendingLogin).toEqual({ ok: false, kind: 'unauthenticated' })
    expect(session.getState().status).toBe('anonymous')
    expect(api.logout).toHaveBeenCalledWith('refresh-4')
  })

  it('a stale identity snapshot cannot lift a newer password-change restriction', async () => {
    const { api, session } = await signedIn()
    const identity = deferred<ApiResult<unknown>>()
    api.send
      .mockReturnValueOnce(identity.promise)
      .mockResolvedValueOnce(http(403, 'PASSWORD_CHANGE_REQUIRED'))

    const load = session.loadIdentity()
    await session.request('/data', GET)
    identity.resolve(ok(USER))
    await load

    expect(session.getState().status).toBe('password-change-required')
  })

  it('applies only the latest of overlapping identity loads', async () => {
    const { api, session } = await signedIn()
    const older = deferred<ApiResult<unknown>>()
    const newer = deferred<ApiResult<unknown>>()
    api.send
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise)

    const first = session.loadIdentity()
    const second = session.loadIdentity()
    newer.resolve(ok({ ...USER, fullName: 'Newer' }))
    await second
    older.resolve(ok({ ...USER, fullName: 'Older' }))
    await first

    expect(session.getState()).toMatchObject({ user: { fullName: 'Newer' } })
  })

  it('does not clear the session when logout-all is answered with an unexpected status', async () => {
    const { api, session } = await signedIn()
    api.send.mockResolvedValueOnce(ok({}, 200))

    expect(await session.logoutAll()).toEqual({
      ok: false,
      kind: 'invalid-response',
    })
    expect(session.getState().status).toBe('authenticated')
  })
})

describe('token storage', () => {
  it('never touches browser storage, cookies or the URL', async () => {
    const touched: string[] = []
    const trap = (name: string) =>
      new Proxy(
        {},
        {
          get: (_target, property) => {
            touched.push(`${name}.${String(property)}`)
            return () => undefined
          },
          set: (_target, property) => {
            touched.push(`${name}.${String(property)}`)
            return true
          },
        },
      )
    vi.stubGlobal('localStorage', trap('localStorage'))
    vi.stubGlobal('sessionStorage', trap('sessionStorage'))
    vi.stubGlobal('indexedDB', trap('indexedDB'))
    vi.stubGlobal('document', trap('document'))
    vi.stubGlobal('location', trap('location'))
    vi.stubGlobal('history', trap('history'))

    const { api, session } = await signedIn()
    api.send.mockResolvedValueOnce(http(401)).mockResolvedValueOnce(ok({}))
    api.refresh.mockResolvedValueOnce(ok(pair(2)))
    await session.request('/data', GET)
    await session.logout()

    expect(touched).toEqual([])
  })

  it('does not expose tokens through the session state', async () => {
    const { session } = await signedIn()
    expect(JSON.stringify(session.getState())).not.toMatch(/access-1|refresh-1/)
  })
})
