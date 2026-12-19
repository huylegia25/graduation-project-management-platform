import { describe, expect, it, vi } from 'vitest'
import { createAuthApi } from '../auth/authApi'
import { describeProjectFailure } from './projectsApi'

describe('activity failures and transfers', () => {
  it('explains workflow-snapshot and file-validation failures', () => {
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 409, code: 'COMPONENT_DISABLED' })).toContain(
      'not enabled',
    )
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 413 })).toContain('larger than')
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 415 })).toContain('not allowed')
  })

  it('uploads a raw file as octet-stream and downloads a blob', async () => {
    const calls: { headers: Record<string, string>; body: unknown }[] = []
    const fetchImpl = vi.fn((_url: string, init: RequestInit) => {
      calls.push({ headers: init.headers as Record<string, string>, body: init.body })
      return Promise.resolve(new Response(new Blob(['%PDF-']), { status: 200 }))
    }) as unknown as typeof fetch
    const api = createAuthApi({ fetchImpl, baseUrl: () => 'http://api.test' })
    const file = new Blob(['%PDF-1.4'])
    await api.send('/x', { method: 'POST', accessToken: 't', rawBody: file })
    expect(calls[0].headers['Content-Type']).toBe('application/octet-stream')
    expect(calls[0].body).toBe(file)
    const result = await api.send('/y', { method: 'GET', accessToken: 't', responseType: 'blob' })
    expect(result.ok && result.data instanceof Blob).toBe(true)
  })
})
