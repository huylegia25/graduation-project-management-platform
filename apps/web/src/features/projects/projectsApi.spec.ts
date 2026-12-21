import { describe, expect, it } from 'vitest'
import { describeProjectFailure } from './projectsApi'
import { describeFailure } from '../admin/adminSchemas'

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

  it('distinguishes date conflicts from duplicate records and makes membership errors cross-term', () => {
    expect(describeFailure({ ok: false, kind: 'http', status: 409, code: 'TERM_DATE_OVERLAP' })).toContain('overlap')
    expect(describeFailure({ ok: false, kind: 'http', status: 409, code: 'TERM_ACTIVATION_NOT_ALLOWED' })).toContain('planned term')
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 409, code: 'TERM_EXPIRED' })).toBe('This academic term has ended.')
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 409, code: 'OPEN_REGISTRATION_EXISTS' })).toBe('This student already has an open registration.')
  })

  it('falls back to a generic message by status without leaking details', () => {
    expect(describeProjectFailure({ ok: false, kind: 'http', status: 404 })).toBe('The record was not found.')
    expect(describeProjectFailure({ ok: false, kind: 'network' })).toContain('could not be reached')
  })
})
