import { describe, expect, it } from 'vitest'
import type { CatalogComponent } from './adminApi'
import { initialForm, toInputs, validateForm } from './workflowForm'

const catalog: CatalogComponent[] = [
  {
    key: 'PROGRESS_REPORTING',
    version: 1,
    displayName: 'Progress Reporting',
    description: null,
    settingsSchema: {
      type: 'object',
      required: ['frequency', 'dueDayOfWeek'],
      properties: {
        frequency: { type: 'string', enum: ['WEEKLY', 'BIWEEKLY'], default: 'WEEKLY' },
        dueDayOfWeek: { type: 'integer', minimum: 1, maximum: 7 },
      },
    },
  },
]

describe('workflow form helpers', () => {
  it('pre-fills schema defaults and leaves required values without a default empty', () => {
    const form = initialForm(catalog, null)
    expect(form.PROGRESS_REPORTING).toEqual({ enabled: false, values: { frequency: 'WEEKLY', dueDayOfWeek: '' } })
  })

  it('validates only enabled components', () => {
    const form = initialForm(catalog, null)
    expect(validateForm(catalog, form)).toEqual({})
    form.PROGRESS_REPORTING.enabled = true
    expect(validateForm(catalog, form)).toEqual({ 'PROGRESS_REPORTING.dueDayOfWeek': 'Required.' })
    form.PROGRESS_REPORTING.values.dueDayOfWeek = 9
    expect(validateForm(catalog, form)['PROGRESS_REPORTING.dueDayOfWeek']).toBe('At most 7.')
  })

  it('sends settings only for enabled components', () => {
    const form = initialForm(catalog, null)
    expect(toInputs(catalog, form)).toEqual([{ key: 'PROGRESS_REPORTING', enabled: false, settings: null }])
    form.PROGRESS_REPORTING.enabled = true
    form.PROGRESS_REPORTING.values.dueDayOfWeek = 5
    expect(toInputs(catalog, form)[0].settings).toEqual({ frequency: 'WEEKLY', dueDayOfWeek: 5 })
  })
})
