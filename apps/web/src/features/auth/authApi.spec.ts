import { describe, expect, it, vi } from 'vitest'
import { createAuthApi } from './authApi'

const BASE = 'https://api.test'
const USER = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.test',
  fullName: 'Synthetic User',
  role: 'STUDENT',
  universityId: '00000000-0000-4000-8000-000000000002',
  mustChangePassword: false,
}
const PAIR = {
  accessToken: 'synthetic-access-token',
  refreshToken: 'synthetic-refresh-token',
  tokenType: 'Bearer',
  expiresIn: 900,
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function setup(respond: () => Response | Promise<Response>) {
  const fetchImpl = vi.fn<typeof fetch>(async () => respond())
  const api = createAuthApi({ fetchImpl, baseUrl: () => BASE })
  return { api, fetchImpl }
}

describe('auth API client', () => {
  it('logs in and validates the response shape', async () => {
    const { api, fetchImpl } = setup(() => json(200, { ...PAIR, user: USER }))
    const result = await api.login('user@example.test', 'synthetic-password')

    expect(result.ok && result.data.user.role).toBe('STUDENT')
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe(`${BASE}/api/v1/auth/login`)
    expect(init?.method).toBe('POST')
    expect(init?.credentials).toBe('omit')
    expect(init?.cache).toBe('no-store')
    expect(JSON.parse(init?.body as string)).toEqual({
      email: 'user@example.test',
      password: 'synthetic-password',
    })
  })

  it('sends the Bearer token for authenticated endpoints and accepts 204', async () => {
    const { api, fetchImpl } = setup(() => new Response(null, { status: 204 }))
    const result = await api.changePassword('access-1', 'old-pass', 'new-pass')

    expect(result).toEqual({ ok: true, status: 204, data: null })
    const headers = fetchImpl.mock.calls[0][1]?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer access-1')
    expect(fetchImpl.mock.calls[0][0]).toBe(`${BASE}/api/v1/auth/change-password`)
  })

  it('maps expected HTTP failures without copying backend messages', async () => {
    const { api } = setup(() =>
      json(403, {
        statusCode: 403,
        message: 'SELECT secret FROM users',
        code: 'PASSWORD_CHANGE_REQUIRED',
      }),
    )
    const result = await api.me('access-1')

    expect(result).toEqual({
      ok: false,
      kind: 'http',
      status: 403,
      code: 'PASSWORD_CHANGE_REQUIRED',
    })
    expect(JSON.stringify(result)).not.toContain('SELECT')
  })

  it('keeps only sanitized validation details', async () => {
    const { api } = setup(() =>
      json(400, {
        message: 'Validation failed',
        details: [
          { field: 'newPassword', rules: ['minLength'] },
          { field: 3, rules: [] },
        ],
      }),
    )
    const result = await api.changePassword('a', 'b', 'c')

    expect(!result.ok && result.kind === 'http' && result.details).toEqual([
      { field: 'newPassword', rules: ['minLength'] },
    ])
  })

  it('reports network failures and a missing base URL', async () => {
    const failing = createAuthApi({
      fetchImpl: () => Promise.reject(new TypeError('boom synthetic-secret')),
      baseUrl: () => BASE,
    })
    const result = await failing.refresh('synthetic-refresh-token')
    expect(result).toEqual({ ok: false, kind: 'network' })

    const fetchImpl = vi.fn<typeof fetch>()
    const unconfigured = createAuthApi({ fetchImpl, baseUrl: () => undefined })
    expect(await unconfigured.logout('synthetic-refresh-token')).toEqual({
      ok: false,
      kind: 'network',
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects unexpected success payloads', async () => {
    const roles = setup(() => json(200, { ...USER, role: 'SUPER_ADMIN' }))
    expect(await roles.api.me('access-1')).toEqual({
      ok: false,
      kind: 'invalid-response',
    })

    const pairs = setup(() => json(200, { accessToken: 'only-access' }))
    expect(await pairs.api.refresh('synthetic-refresh-token')).toEqual({
      ok: false,
      kind: 'invalid-response',
    })

    const html = setup(() => new Response('<html></html>', { status: 200 }))
    expect(await html.api.login('a@example.test', 'x')).toEqual({
      ok: false,
      kind: 'invalid-response',
    })
  })

  it('requires the exact success status', async () => {
    const logout = setup(() => json(200, { ok: true }))
    expect(await logout.api.logout('synthetic-refresh-token')).toEqual({
      ok: false,
      kind: 'invalid-response',
    })
    const logoutAll = setup(() => new Response('<html></html>', { status: 200 }))
    expect(await logoutAll.api.logoutAll('access-1')).toEqual({
      ok: false,
      kind: 'invalid-response',
    })
    const login = setup(() => json(201, { ...PAIR, user: USER }))
    expect(await login.api.login('a@example.test', 'x')).toEqual({
      ok: false,
      kind: 'invalid-response',
    })
  })

  it.each([
    ['zero expiresIn', { expiresIn: 0 }],
    ['negative expiresIn', { expiresIn: -5 }],
    ['fractional expiresIn', { expiresIn: 1.5 }],
    ['string expiresIn', { expiresIn: '900' }],
    ['too short refresh token', { refreshToken: 'short' }],
    ['overlong refresh token', { refreshToken: 'r'.repeat(257) }],
    ['access token with whitespace', { accessToken: 'abc def' }],
    ['access token with a newline', { accessToken: 'abc\ndef' }],
    ['wrong token type', { tokenType: 'Basic' }],
  ])('rejects a token pair with %s', async (_name, override) => {
    const { api } = setup(() => json(200, { ...PAIR, ...override }))
    expect(await api.refresh('synthetic-refresh-token')).toEqual({
      ok: false,
      kind: 'invalid-response',
    })
  })

  it.each([
    ['a PLATFORM_ADMIN bound to a university', { role: 'PLATFORM_ADMIN' }],
    ['a STUDENT without a university', { universityId: null }],
    ['a non-UUID user id', { id: 'not-a-uuid' }],
    ['a non-UUID university id', { universityId: 'x' }],
    ['a missing mustChangePassword', { mustChangePassword: undefined }],
  ])('rejects an identity with %s', async (_name, override) => {
    const { api } = setup(() => json(200, { ...USER, ...override }))
    expect(await api.me('access-1')).toEqual({
      ok: false,
      kind: 'invalid-response',
    })
  })

  it('accepts a PLATFORM_ADMIN without a university', async () => {
    const { api } = setup(() =>
      json(200, { ...USER, role: 'PLATFORM_ADMIN', universityId: null }),
    )
    expect((await api.me('access-1')).ok).toBe(true)
  })

  it('drops unknown error codes and unsafe validation identifiers', async () => {
    const { api } = setup(() =>
      json(400, {
        code: 'SECRET_INTERNAL_CODE',
        details: [
          { field: 'newPassword', rules: ['minLength', 'drop table users', 5] },
          { field: 'a b; secret', rules: ['x'] },
          ...Array.from({ length: 40 }, () => ({ field: 'f', rules: ['r'] })),
        ],
      }),
    )
    const result = await api.changePassword('a', 'b', 'c')

    expect(result).toMatchObject({ ok: false, status: 400 })
    expect(!result.ok && result.kind === 'http' && result.code).toBeUndefined()
    const details = !result.ok && result.kind === 'http' ? result.details : []
    expect(details?.[0]).toEqual({ field: 'newPassword', rules: ['minLength'] })
    expect(details?.length).toBeLessThanOrEqual(20)
    expect(JSON.stringify(result)).not.toMatch(/secret|drop table/)
  })

  it('never logs or persists credentials', async () => {
    const spies = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'error'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'info'),
      vi.spyOn(console, 'debug'),
    ]
    const { api } = setup(() => json(200, { ...PAIR, user: USER }))
    await api.login('user@example.test', 'synthetic-password')

    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})
