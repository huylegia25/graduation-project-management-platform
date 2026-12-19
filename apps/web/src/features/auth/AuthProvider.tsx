import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { AuthContext, type AuthContextValue } from './authContext'
import type { LoginNotice } from './authMessages'
import { authSession, type SessionManager } from './sessionManager'

interface AuthProviderProps {
  children: ReactNode
  /** Injectable for tests; the application uses the in-memory singleton. */
  session?: SessionManager
}

/**
 * Bridges the session manager (the single source of truth) to React. Tokens
 * never enter React state or context, only the token-free session state does.
 */
export function AuthProvider({ children, session = authSession }: AuthProviderProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState)
  const [notice, setNotice] = useState<LoginNotice | null>(null)
  // Set while a user-initiated action may end the session, so it is not reported as expiry.
  const userInitiatedEnd = useRef(false)
  const clearNotice = useCallback(() => setNotice(null), [])

  useEffect(() => {
    let previous = session.getState().status
    // The cleanup unsubscribes, so StrictMode's mount/unmount/mount leaves one listener.
    return session.subscribe((next) => {
      if (previous !== 'anonymous' && next.status === 'anonymous' && !userInitiatedEnd.current) {
        setNotice({ kind: 'expired' })
      }
      if (next.status !== 'anonymous') setNotice(null)
      previous = next.status
    })
  }, [session])

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      notice,
      clearNotice,
      login: (email, password) => session.login(email, password),
      async logout() {
        userInitiatedEnd.current = true
        try {
          const outcome = await session.logout()
          setNotice({ kind: 'signed-out', revocation: outcome.serverRevocation })
          return outcome
        } finally {
          userInitiatedEnd.current = false
        }
      },
      async logoutAll() {
        userInitiatedEnd.current = true
        try {
          const result = await session.logoutAll()
          if (result.ok) setNotice({ kind: 'signed-out-all' })
          else if (session.getState().status === 'anonymous') setNotice({ kind: 'expired' })
          return result
        } finally {
          userInitiatedEnd.current = false
        }
      },
      async changePassword(currentPassword, newPassword) {
        userInitiatedEnd.current = true
        try {
          const result = await session.changePassword(currentPassword, newPassword)
          if (result.ok) setNotice({ kind: 'password-changed' })
          else if (session.getState().status === 'anonymous') setNotice({ kind: 'expired' })
          return result
        } finally {
          userInitiatedEnd.current = false
        }
      },
    }),
    [state, notice, clearNotice, session],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
