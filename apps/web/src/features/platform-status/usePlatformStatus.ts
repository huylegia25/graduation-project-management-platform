import { useEffect, useState } from 'react'
import { fetchPlatformStatus, type PlatformStatus } from './statusApi'

export type PlatformStatusState =
  | { phase: 'loading' }
  | { phase: 'loaded'; status: PlatformStatus }

export function usePlatformStatus() {
  const [state, setState] = useState<PlatformStatusState>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    void fetchPlatformStatus(controller.signal).then((status) => {
      if (!controller.signal.aborted) {
        setState({ phase: 'loaded', status })
      }
    })

    return () => controller.abort()
  }, [attempt])

  const refresh = () => {
    setState({ phase: 'loading' })
    setAttempt((value) => value + 1)
  }

  return { state, refresh }
}
