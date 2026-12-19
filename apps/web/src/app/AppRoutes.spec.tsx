// @vitest-environment jsdom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthApi } from '../features/auth/authApi'
import { AuthProvider } from '../features/auth/AuthProvider'
import { createSessionManager, type SessionManager } from '../features/auth/sessionManager'
import { safeReturnPath } from '../features/auth/roles'
import type {
  ApiResult,
  AuthenticatedUser,
  LoginResponse,
  TokenPair,
  UserRole,
} from '../features/auth/authTypes'
import { AppRoutes } from './AppRoutes'
import { notificationsApi } from '../features/dashboard/notificationsApi'
import { projectsApi } from '../features/projects/projectsApi'

const UNIVERSITY_ID = '00000000-0000-4000-8000-000000000002'

function userOf(role: UserRole, mustChangePassword = false): AuthenticatedUser {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'synthetic.user@example.test',
    fullName: 'Synthetic User',
    role,
    universityId: role === 'PLATFORM_ADMIN' ? null : UNIVERSITY_ID,
    mustChangePassword,
  }
}

function pair(n: number): TokenPair {
  return {
    accessToken: `access-${n}`,
    refreshToken: `refresh-token-synthetic-${n}`,
    tokenType: 'Bearer',
    expiresIn: 900,
  }
}

function loginOf(user: AuthenticatedUser): LoginResponse {
  return { ...pair(1), user }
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
  return {
    send: vi.fn<AuthApi['send']>(),
    login: vi.fn<AuthApi['login']>(),
    refresh: vi.fn<AuthApi['refresh']>(),
    logout: vi.fn<AuthApi['logout']>(async () => ok(null, 204)),
    logoutAll: vi.fn<AuthApi['logoutAll']>(),
    me: vi.fn<AuthApi['me']>(),
    changePassword: vi.fn<AuthApi['changePassword']>(),
  } satisfies AuthApi
}

type FakeApi = ReturnType<typeof createFakeApi>

function mount(path: string, options: { session?: SessionManager; api?: FakeApi; strict?: boolean } = {}) {
  const api = options.api ?? createFakeApi()
  const session = options.session ?? createSessionManager(api)
  const tree = (
    <AuthProvider session={session}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AuthProvider>
  )
  const view = render(options.strict === false ? tree : <StrictMode>{tree}</StrictMode>)
  return { api, session, ...view }
}

async function signedIn(role: UserRole, mustChangePassword = false) {
  const api = createFakeApi()
  api.login.mockResolvedValueOnce(ok(loginOf(userOf(role, mustChangePassword))))
  const session = createSessionManager(api)
  await session.login('synthetic.user@example.test', 'synthetic-password')
  return { api, session }
}

async function openAccountMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Account menu, Synthetic User' }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('shows scoped dashboard totals and lets a student mark an inbox item as read', async () => {
  const { session } = await signedIn('STUDENT')
  const notification = {
    id: 'notice-1',
    subject: 'Group thesis',
    message: 'Final document approved.',
    createdAt: '2026-12-19T10:00:00Z',
    readAt: null,
  }
  vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
    ok({ items: [], total: 3, page: 1, pageSize: 1 }),
  )
  const list = vi.spyOn(notificationsApi, 'list')
    .mockResolvedValueOnce(ok({ items: [notification], total: 1, page: 1, pageSize: 10 }))
    .mockResolvedValueOnce(ok({
      items: [{ ...notification, readAt: notification.createdAt }],
      total: 1, page: 1, pageSize: 10,
    }))
  const mark = vi.spyOn(notificationsApi, 'markRead').mockResolvedValueOnce(ok(null, 204))

  mount('/student', { session, strict: false })
  expect(await screen.findByText('3')).toBeTruthy()
  expect(await screen.findByText(notification.message)).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Mark notification for Group thesis as read' }))
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  expect(mark).toHaveBeenCalledWith(notification.id)
  await screen.findByText(notification.message)
  expect(screen.queryByText('Unread')).toBeNull()
})

describe('login page', () => {
  it('explains that sign-in is unavailable when VITE_AUTH_ENABLED is false', () => {
    vi.stubEnv('VITE_AUTH_ENABLED', 'false')
    const { api } = mount('/login')
    expect(screen.getByRole('heading', { name: 'Sign in unavailable' })).toBeTruthy()
    expect(screen.getByText(/Sign-in is not available in this environment/)).toBeTruthy()
    expect(screen.queryByLabelText('Email')).toBeNull()
    expect(api.login).not.toHaveBeenCalled()
  })

  it.each([undefined, '', 'true', 'anything'])(
    'keeps the sign-in form when VITE_AUTH_ENABLED is %j',
    (value) => {
      vi.stubEnv('VITE_AUTH_ENABLED', value as string)
      mount('/login')
      expect(screen.getByLabelText('Email')).toBeTruthy()
    },
  )

  it('shows validation errors and does not call the API for empty input', async () => {
    const user = userEvent.setup()
    const { api } = mount('/login')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Enter your email address.')).toBeTruthy()
    expect(screen.getByText('Enter your password.')).toBeTruthy()
    expect(api.login).not.toHaveBeenCalled()
  })

  it('sends the trimmed email and the password exactly as typed', async () => {
    const user = userEvent.setup()
    const api = createFakeApi()
    api.login.mockResolvedValueOnce(ok(loginOf(userOf('STUDENT'))))
    mount('/login', { api })
    await user.type(screen.getByLabelText('Email'), '  Synthetic.User@Example.test ')
    await user.type(screen.getByLabelText('Password'), ' pass word ')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(api.login).toHaveBeenCalledTimes(1))
    expect(api.login).toHaveBeenCalledWith('Synthetic.User@Example.test', ' pass word ')
  })

  it('toggles password visibility', async () => {
    const user = userEvent.setup()
    mount('/login')
    const field = screen.getByLabelText('Password')
    expect(field.getAttribute('type')).toBe('password')
    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(field.getAttribute('type')).toBe('text')
  })

  it.each([
    [http(401), 'Invalid email or password, or the account is not available.'],
    [http(429), 'Too many attempts. Wait a moment and try again.'],
    [http(503), 'The service is temporarily unavailable. Try again in a few minutes.'],
    [{ ok: false, kind: 'network' } as const, 'Cannot reach the server. Check your connection and try again.'],
    [
      { ok: false, kind: 'invalid-response' } as const,
      'The server returned an unexpected response. Try again later.',
    ],
  ])('shows a safe message for a failed login (%#)', async (result, message) => {
    const user = userEvent.setup()
    const api = createFakeApi()
    api.login.mockResolvedValueOnce(result)
    mount('/login', { api })
    await user.type(screen.getByLabelText('Email'), 'a@example.test')
    await user.type(screen.getByLabelText('Password'), 'wrong-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(screen.queryByText(/wrong-password/)).toBeNull()
  })

  it('prevents duplicate submissions while a login is pending', async () => {
    const user = userEvent.setup()
    const api = createFakeApi()
    const pending = deferred<ApiResult<LoginResponse>>()
    api.login.mockReturnValueOnce(pending.promise)
    mount('/login', { api })
    await user.type(screen.getByLabelText('Email'), 'a@example.test')
    await user.type(screen.getByLabelText('Password'), 'synthetic-password{Enter}')
    await user.keyboard('{Enter}')
    const button = await screen.findByRole('button', { name: 'Signing in' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(button)
    expect(api.login).toHaveBeenCalledTimes(1)
    await act(async () => {
      pending.resolve(ok(loginOf(userOf('STUDENT'))))
    })
    expect(await screen.findByRole('heading', { name: 'Student' })).toBeTruthy()
  })

  it.each<[UserRole, string, string]>([
    ['PLATFORM_ADMIN', 'Platform Administrator', '/platform'],
    ['UNIVERSITY_ADMIN', 'University Administrator', '/university'],
    ['LECTURER', 'Lecturer', '/lecturer'],
    ['STUDENT', 'Student', '/student'],
  ])('lands %s on the role home page', async (role, label) => {
    const user = userEvent.setup()
    const api = createFakeApi()
    api.login.mockResolvedValueOnce(ok(loginOf(userOf(role))))
    mount('/login', { api })
    await user.type(screen.getByLabelText('Email'), 'a@example.test')
    await user.type(screen.getByLabelText('Password'), 'synthetic-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: label })).toBeTruthy()
  })

  it('returns to the originally requested page inside the role area after login', async () => {
    const user = userEvent.setup()
    const api = createFakeApi()
    api.login.mockResolvedValueOnce(ok(loginOf(userOf('LECTURER'))))
    mount('/lecturer/projects', { api })
    await user.type(await screen.findByLabelText('Email'), 'a@example.test')
    await user.type(screen.getByLabelText('Password'), 'synthetic-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Supervised projects' })).toBeTruthy()
  })

  it('sends a user who must change the password to the change-password page', async () => {
    const user = userEvent.setup()
    const api = createFakeApi()
    api.login.mockResolvedValueOnce(ok(loginOf(userOf('PLATFORM_ADMIN', true))))
    mount('/login', { api })
    await user.type(screen.getByLabelText('Email'), 'a@example.test')
    await user.type(screen.getByLabelText('Password'), 'synthetic-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Change password' })).toBeTruthy()
  })
})

describe('safeReturnPath', () => {
  it.each([
    ['https://evil.example/lecturer', 'LECTURER'],
    ['//evil.example', 'LECTURER'],
    ['/\\evil.example', 'LECTURER'],
    ['/platform', 'LECTURER'],
    ['/change-password', 'LECTURER'],
    ['/lecturerx', 'LECTURER'],
    [undefined, 'LECTURER'],
  ] as const)('rejects %s', (value, role) => {
    expect(safeReturnPath(value, role)).toBeNull()
  })

  it('accepts a path inside the role area', () => {
    expect(safeReturnPath('/lecturer/projects?x=1', 'LECTURER')).toBe('/lecturer/projects?x=1')
  })
})

describe('protected routes', () => {
  it('redirects anonymous users to the login page', async () => {
    mount('/student')
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
  })

  it('redirects the root path by session state', async () => {
    const { session } = await signedIn('UNIVERSITY_ADMIN')
    mount('/', { session })
    expect(await screen.findByRole('heading', { name: 'University Administrator' })).toBeTruthy()
  })

  it.each<[UserRole, string]>([
    ['PLATFORM_ADMIN', '/platform'],
    ['UNIVERSITY_ADMIN', '/university'],
    ['LECTURER', '/lecturer'],
    ['STUDENT', '/student'],
  ])('denies %s access to the other role areas', async (role, own) => {
    const { session } = await signedIn(role)
    for (const path of ['/platform', '/university', '/lecturer', '/student'].filter((p) => p !== own)) {
      const view = mount(path, { session })
      expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeTruthy()
      view.unmount()
    }
  })

  it('forces a mandatory password change before any role route', async () => {
    const { session } = await signedIn('LECTURER', true)
    mount('/lecturer', { session })
    expect(await screen.findByRole('heading', { name: 'Change password' })).toBeTruthy()
    expect(screen.getByText('You must set a new password before you can continue.')).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('keeps the logout action available while a password change is required', async () => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('LECTURER', true)
    mount('/change-password', { session })
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(api.logout).toHaveBeenCalledTimes(1)
  })

  it('shows a not-found page for unknown routes', async () => {
    mount('/nope')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy()
  })

  it('keeps the public platform status page', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)))
    mount('/status')
    expect(await screen.findByText('Platform status (Milestone 0)')).toBeTruthy()
    expect(screen.getByText('Frontend')).toBeTruthy()
  })
})

describe('change password', () => {
  async function fill(user: ReturnType<typeof userEvent.setup>, current: string, next: string, confirm: string) {
    await user.type(screen.getByLabelText('Current password'), current)
    await user.type(screen.getByLabelText('New password'), next)
    await user.type(screen.getByLabelText('Confirm new password'), confirm)
    await user.click(screen.getByRole('button', { name: 'Change password' }))
  }

  it('validates length and confirmation without sending a request', async () => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('STUDENT', true)
    mount('/change-password', { session })
    await fill(user, 'old-password-value', 'short', 'different')
    expect(await screen.findByText('Use at least 15 characters.')).toBeTruthy()
    expect(screen.getByText('The passwords do not match.')).toBeTruthy()
    expect(api.changePassword).not.toHaveBeenCalled()
  })

  it('returns to the login page after a successful change', async () => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('STUDENT', true)
    api.changePassword.mockResolvedValueOnce(ok(null, 204))
    mount('/change-password', { session })
    await fill(user, 'old-password-value', 'a brand new passphrase', 'a brand new passphrase')
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(screen.getByText('Password changed. Sign in with your new password.')).toBeTruthy()
    expect(api.changePassword).toHaveBeenCalledWith(
      'access-1',
      'old-password-value',
      'a brand new passphrase',
    )
    expect(session.getState().status).toBe('anonymous')
  })

  it('maps backend policy rule names to messages', async () => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('STUDENT')
    api.changePassword.mockResolvedValueOnce({
      ok: false,
      kind: 'http',
      status: 400,
      details: [{ field: 'newPassword', rules: ['commonPassword'] }],
    })
    mount('/change-password', { session })
    await fill(user, 'old-password-value', 'password1234567890', 'password1234567890')
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This password is too common. Choose a different one.',
    )
    expect(session.getState().status).toBe('authenticated')
  })

  it('shows a wrong-current-password message for 403 and does not retry', async () => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('STUDENT')
    api.changePassword.mockResolvedValueOnce(http(403))
    mount('/change-password', { session })
    await fill(user, 'old-password-value', 'a brand new passphrase', 'a brand new passphrase')
    expect((await screen.findByRole('alert')).textContent).toContain('current password is incorrect')
    expect(api.changePassword).toHaveBeenCalledTimes(1)
    expect(api.refresh).not.toHaveBeenCalled()
  })

  it('does not replay the mutation when the session is stale', async () => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('STUDENT')
    api.changePassword.mockResolvedValueOnce(http(401))
    mount('/change-password', { session })
    await fill(user, 'old-password-value', 'a brand new passphrase', 'a brand new passphrase')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('session has expired')
    expect(api.changePassword).toHaveBeenCalledTimes(1)
    expect(api.refresh).not.toHaveBeenCalled()
    await user.click(within(alert).getByRole('button', { name: 'Sign in again' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
  })
})

describe('shell, logout and session expiry', () => {
  it('shows the authenticated name and role', async () => {
    const user = userEvent.setup()
    const { session } = await signedIn('LECTURER')
    mount('/lecturer', { session })
    await openAccountMenu(user)
    expect(await screen.findByText('Lecturer', { selector: 'p' })).toBeTruthy()
  })

  it('keeps the long identity in the account menu and gives the compact account button an accessible name', async () => {
    const user = userEvent.setup()
    const { session } = await signedIn('LECTURER')
    mount('/lecturer', { session })
    const button = screen.getByRole('button', { name: 'Account menu, Synthetic User' })
    expect(button.getAttribute('aria-haspopup')).toBe('menu')
    await user.click(button)
    expect(await screen.findByText('Lecturer', { selector: 'p' })).toBeTruthy()
    expect(screen.getAllByText('Synthetic User').length).toBeGreaterThan(0)
  })

  it('describes the implemented password policy on the change-password page', async () => {
    const { session } = await signedIn('STUDENT', true)
    mount('/change-password', { session })
    expect(await screen.findByText('Use 15–128 characters. Avoid commonly used passwords.')).toBeTruthy()
  })

  it.each([
    ['unconfirmed', 'did not confirm that the session was revoked'],
  ])('reports a %s logout without overstating revocation', async (outcome, text) => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('STUDENT')
    if (outcome === 'unconfirmed') api.logout.mockResolvedValueOnce({ ok: false, kind: 'network' })
    mount('/student', { session })
    await openAccountMenu(user)
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(screen.getByText(new RegExp(text.replace('.', '\\.')))).toBeTruthy()
    expect(session.getState().status).toBe('anonymous')
  })

  it('signs out of all devices and reports the server confirmation', async () => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('STUDENT')
    api.send.mockResolvedValueOnce(ok(null, 204))
    mount('/student', { session })
    await openAccountMenu(user)
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out of all devices' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(screen.getByText(/confirmed the request to sign out of all devices/)).toBeTruthy()
    expect(api.send).toHaveBeenCalledWith('/api/v1/auth/logout-all', expect.objectContaining({ method: 'POST', accessToken: 'access-1' }))
  })

  it('keeps the session when sign out of all devices fails', async () => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('STUDENT')
    api.send.mockResolvedValueOnce(http(500))
    mount('/student', { session })
    await openAccountMenu(user)
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out of all devices' }))
    expect(await screen.findByText(/you are still signed in/)).toBeTruthy()
    expect(session.getState().status).toBe('authenticated')
    expect(screen.getByRole('heading', { name: 'Student' })).toBeTruthy()
  })

  it('shows the expiry notice when sign out of all devices finds the session already revoked', async () => {
    const user = userEvent.setup()
    const { session, api } = await signedIn('STUDENT')
    api.send.mockResolvedValueOnce(http(401))
    api.refresh.mockResolvedValueOnce(http(401))
    mount('/student', { session })
    await openAccountMenu(user)
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out of all devices' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(screen.getByText('Your session has ended. Sign in again to continue.')).toBeTruthy()
  })

  it('redirects to the login page with an expiry notice when the session cannot be refreshed', async () => {
    const { session, api } = await signedIn('STUDENT')
    api.send.mockResolvedValueOnce(http(401))
    api.refresh.mockResolvedValueOnce(http(401))
    mount('/student', { session })
    await screen.findByRole('heading', { name: 'Student' })
    await act(async () => {
      await session.request('/api/v1/anything', { method: 'GET' })
    })
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(screen.getByText('Your session has ended. Sign in again to continue.')).toBeTruthy()
  })
})

describe('React integration', () => {
  function countingSession() {
    const api = createFakeApi()
    const session = createSessionManager(api)
    let active = 0
    const subscribe = session.subscribe
    const spy: SessionManager = {
      ...session,
      subscribe(listener) {
        active += 1
        const unsubscribe = subscribe(listener)
        let done = false
        return () => {
          if (!done) {
            done = true
            active -= 1
          }
          unsubscribe()
        }
      },
    }
    return { spy, active: () => active }
  }

  it('leaves the same number of subscriptions under StrictMode and releases them on unmount', () => {
    const plain = countingSession()
    const a = mount('/login', { session: plain.spy, strict: false })
    const expected = plain.active()
    a.unmount()
    expect(plain.active()).toBe(0)

    const strict = countingSession()
    const b = mount('/login', { session: strict.spy, strict: true })
    expect(strict.active()).toBe(expected)
    b.unmount()
    expect(strict.active()).toBe(0)
  })

  it('does not make network requests just by rendering', () => {
    const { api } = mount('/login')
    expect(api.login).not.toHaveBeenCalled()
    expect(api.me).not.toHaveBeenCalled()
    expect(api.refresh).not.toHaveBeenCalled()
  })

  it('does not write tokens to browser storage', async () => {
    const user = userEvent.setup()
    const api = createFakeApi()
    api.login.mockResolvedValueOnce(ok(loginOf(userOf('STUDENT'))))
    mount('/login', { api })
    await user.type(screen.getByLabelText('Email'), 'a@example.test')
    await user.type(screen.getByLabelText('Password'), 'synthetic-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { name: 'Student' })
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
    expect(document.cookie).toBe('')
    expect(document.body.innerHTML).not.toContain('access-1')
    expect(document.body.innerHTML).not.toContain('refresh-token-synthetic')
  })
})
