import { describe, expect, it } from 'vitest'
import { describeProjectFailure } from './projectsApi'

describe('describeProjectFailure', () => {
  it('maps documented API error codes to specific messages', () => {
    const text = describeProjectFailure({ ok: false, kind: 'http', status: 409, code: 'WORKFLOW_NOT_PUBLISHED' })
    expect(text).toContain('No workflow configuration is published')
  })

  it('explains the graduation and membership rules', () => {
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 409, code: 'STUDENT_GRADUATED' })).toContain(
      'completed a graduation project',
    )
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 409, code: 'MEMBERS_NOT_CONFIRMED' })).toContain(
      'confirm',
    )
  })

  it('falls back to a generic message by status without leaking details', () => {
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 404 })).toBe('The record was not found.')
    expect(describeProjectFailure({ ok: false, kind: 'network' })).toContain('could not be reached')
  })

  it('explains an active project conflict without limiting it to the current term', () => {
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 409, code: 'STUDENT_ALREADY_HAS_PROJECT' }))
      .toBe('This student already has an active project.')
  })
})
