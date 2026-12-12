import { getApiBaseUrl } from '../../shared/api/http'
import type { ApiStatus, DatabaseStatus } from './statusApi'
import { usePlatformStatus } from './usePlatformStatus'

type Tone = 'ok' | 'warn' | 'error' | 'neutral'

interface StatusView {
  label: string
  tone: Tone
}

const API_VIEWS: Record<ApiStatus, StatusView> = {
  ok: { label: 'Reachable', tone: 'ok' },
  unreachable: { label: 'Unreachable', tone: 'error' },
  not_configured: { label: 'VITE_API_BASE_URL is not configured', tone: 'warn' },
}

const DATABASE_VIEWS: Record<DatabaseStatus, StatusView> = {
  ok: { label: 'Connected', tone: 'ok' },
  unavailable: { label: 'Unavailable', tone: 'error' },
  not_configured: { label: 'Not configured', tone: 'warn' },
  disabled: { label: 'Check disabled in this environment', tone: 'warn' },
  unknown: { label: 'Unknown (API not reachable)', tone: 'neutral' },
}

const LOADING_VIEW: StatusView = { label: 'Checking…', tone: 'neutral' }

function StatusRow({ name, view }: { name: string; view: StatusView }) {
  return (
    <li className="status-row">
      <span className="status-name">{name}</span>
      <span className={`status-badge status-${view.tone}`}>{view.label}</span>
    </li>
  )
}

export function PlatformStatusPage() {
  const { state, refresh } = usePlatformStatus()
  const loading = state.phase === 'loading'

  const apiView = loading ? LOADING_VIEW : API_VIEWS[state.status.api]
  const databaseView = loading
    ? LOADING_VIEW
    : DATABASE_VIEWS[state.status.database]

  return (
    <main className="status-page">
      <h1>Graduation Project Management Platform</h1>
      <p className="status-subtitle">Platform status (Milestone 0)</p>

      <ul className="status-list" aria-busy={loading}>
        <StatusRow name="Frontend" view={{ label: 'Running', tone: 'ok' }} />
        <StatusRow name="API" view={apiView} />
        <StatusRow name="Database" view={databaseView} />
      </ul>

      <p className="status-meta">API base URL: {getApiBaseUrl() ?? 'not set'}</p>
      <button type="button" onClick={refresh} disabled={loading}>
        {loading ? 'Checking…' : 'Check again'}
      </button>
    </main>
  )
}
