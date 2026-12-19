import { useCallback, useEffect, useState } from 'react'
import type { ApiResult } from '../auth/authTypes'
import type { Page } from './adminApi'
import { describeFailure } from './adminSchemas'

export const PAGE_SIZE = 10

export interface ListState<T> {
  data: Page<T> | null
  loading: boolean
  error: string | null
  reload: () => void
}

interface Settled<T> {
  key: string
  data: Page<T> | null
  error: string | null
}

/** Loads a page of records; a result for a stale key is ignored. */
export function useList<T>(load: () => Promise<ApiResult<Page<T>>>, deps: unknown[]): ListState<T> {
  const [tick, setTick] = useState(0)
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const key = JSON.stringify([...deps, tick])

  useEffect(() => {
    let current = true
    void load().then((result) => {
      if (!current) return
      setSettled(
        result.ok
          ? { key, data: result.data, error: null }
          : { key, data: null, error: describeFailure(result) },
      )
    })
    return () => {
      current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const reload = useCallback(() => setTick((value) => value + 1), [])
  return {
    data: settled?.data ?? null,
    loading: settled?.key !== key,
    error: settled?.key === key ? settled.error : null,
    reload,
  }
}

export function formatDateTime(value: string | null): string {
  if (!value) return 'Never'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
}
