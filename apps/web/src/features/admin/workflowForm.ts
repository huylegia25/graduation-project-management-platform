import type {
  CatalogComponent,
  JsonSchema,
  WorkflowComponentInput,
  WorkflowConfigurationRecord,
} from './adminApi'

export interface ComponentFormState {
  enabled: boolean
  /** Raw field values; '' means "not filled in". */
  values: Record<string, unknown>
}

export type WorkflowFormState = Record<string, ComponentFormState>

/** Pre-fills settings from the schema defaults; properties without a default stay empty. */
export function defaultValues(schema: JsonSchema): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const [name, property] of Object.entries(schema.properties ?? {})) {
    values[name] = property.default ?? ''
  }
  return values
}

/** Starts from the draft, else the published configuration, else disabled defaults. */
export function initialForm(
  catalog: CatalogComponent[],
  base: WorkflowConfigurationRecord | null,
): WorkflowFormState {
  const form: WorkflowFormState = {}
  for (const component of catalog) {
    const existing = base?.components.find((c) => c.key === component.key)
    form[component.key] = {
      enabled: existing?.enabled ?? false,
      values: { ...defaultValues(component.settingsSchema), ...(existing?.settings ?? {}) },
    }
  }
  return form
}

function fieldError(property: JsonSchema, value: unknown): string | null {
  if (value === '' || value === undefined || value === null) return 'Required.'
  if (property.type === 'array' && Array.isArray(value) && value.length === 0) return 'Select at least one.'
  if (property.type === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value)) return 'Enter a whole number.'
    if (property.minimum !== undefined && value < property.minimum) return `At least ${property.minimum}.`
    if (property.maximum !== undefined && value > property.maximum) return `At most ${property.maximum}.`
  }
  return null
}

/** Errors by `componentKey.property` for enabled components only. */
export function validateForm(
  catalog: CatalogComponent[],
  form: WorkflowFormState,
): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const component of catalog) {
    const state = form[component.key]
    if (!state?.enabled) continue
    for (const [name, property] of Object.entries(component.settingsSchema.properties ?? {})) {
      const message = fieldError(property, state.values[name])
      if (message) errors[`${component.key}.${name}`] = message
    }
  }
  return errors
}

/** Disabled components are saved without settings. */
export function toInputs(catalog: CatalogComponent[], form: WorkflowFormState): WorkflowComponentInput[] {
  return catalog.map((component) => {
    const state = form[component.key]
    return {
      key: component.key,
      enabled: state.enabled,
      settings: state.enabled ? { ...state.values } : null,
    }
  })
}
