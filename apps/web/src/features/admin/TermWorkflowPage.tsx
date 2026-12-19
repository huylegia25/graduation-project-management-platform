import { useCallback, useEffect, useState } from 'react'
import { Link as RouterLink, useParams } from 'react-router'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material'
import {
  universityApi,
  type CatalogComponent,
  type JsonSchema,
  type TermRecord,
  type TermWorkflowRecord,
  type WorkflowConfigurationRecord,
} from './adminApi'
import { describeFailure } from './adminSchemas'
import { ConfirmDialog, PageHeader } from './adminKit'
import { formatDateTime } from './adminHooks'
import { initialForm, toInputs, validateForm, type WorkflowFormState } from './workflowForm'
import { ROUTES } from '../auth/roles'

interface Loaded {
  term: TermRecord
  catalog: CatalogComponent[]
  workflow: TermWorkflowRecord
}

type LoadState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: Loaded }

function SettingField({
  name,
  property,
  value,
  error,
  disabled,
  onChange,
}: {
  name: string
  property: JsonSchema
  value: unknown
  error?: string
  disabled: boolean
  onChange: (value: unknown) => void
}) {
  const label = name.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())
  const help = error ?? property.description
  if (property.type === 'boolean') {
    return (
      <Box>
        <FormControlLabel
          control={<Switch checked={value === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />}
          label={label}
        />
        {help && <Typography variant="caption" color="text.secondary" component="p">{help}</Typography>}
      </Box>
    )
  }
  if (property.type === 'array') {
    const options = (property.items?.enum ?? []) as string[]
    return (
      <TextField
        select
        label={label}
        value={Array.isArray(value) ? value : []}
        disabled={disabled}
        error={Boolean(error)}
        helperText={help}
        onChange={(e) => onChange(e.target.value)}
        slotProps={{ select: { multiple: true } }}
      >
        {options.map((option) => (
          <MenuItem key={option} value={option}>{option}</MenuItem>
        ))}
      </TextField>
    )
  }
  if (property.enum) {
    return (
      <TextField select label={label} value={value ?? ''} disabled={disabled} error={Boolean(error)} helperText={help} onChange={(e) => onChange(e.target.value)}>
        {property.enum.map((option) => (
          <MenuItem key={String(option)} value={String(option)}>{String(option)}</MenuItem>
        ))}
      </TextField>
    )
  }
  return (
    <TextField
      type="number"
      label={label}
      value={value ?? ''}
      disabled={disabled}
      error={Boolean(error)}
      helperText={help}
      onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
    />
  )
}

function PublishedSummary({ config }: { config: WorkflowConfigurationRecord }) {
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={1}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography variant="h2" component="h2">Published configuration</Typography>
          <Chip size="small" color="success" label={`Version ${config.version}`} />
        </Stack>
        <Typography color="text.secondary">
          Published {formatDateTime(config.publishedAt)}. New projects of this term receive a copy of these settings.
        </Typography>
        {config.components.map((component) => (
          <Box key={component.key}>
            <Typography>
              <strong>{component.displayName}</strong> — {component.enabled ? 'enabled' : 'disabled'}
            </Typography>
            {component.enabled && component.settings && (
              <Typography variant="body2" color="text.secondary">
                {Object.entries(component.settings).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join(' · ')}
              </Typography>
            )}
          </Box>
        ))}
      </Stack>
    </Paper>
  )
}

function Editor({ data, onChanged }: { data: Loaded; onChanged: () => void }) {
  const { term, catalog, workflow } = data
  const closed = term.status === 'CLOSED'
  const [form, setForm] = useState<WorkflowFormState>(() => initialForm(catalog, workflow.draft ?? workflow.published))
  const [dirty, setDirty] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<{ severity: 'success' | 'error'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState(false)

  const update = (key: string, patch: (state: WorkflowFormState[string]) => WorkflowFormState[string]) => {
    setForm((current) => ({ ...current, [key]: patch(current[key]) }))
    setDirty(true)
    setMessage(null)
  }

  const save = async (): Promise<boolean> => {
    const found = validateForm(catalog, form)
    setErrors(found)
    if (Object.keys(found).length > 0) {
      setMessage({ severity: 'error', text: 'Fix the highlighted settings before saving.' })
      return false
    }
    setSaving(true)
    const result = await universityApi.saveWorkflowDraft(term.id, toInputs(catalog, form))
    setSaving(false)
    if (!result.ok) {
      setMessage({ severity: 'error', text: describeFailure(result) })
      return false
    }
    setDirty(false)
    setMessage({ severity: 'success', text: 'Draft saved.' })
    onChanged()
    return true
  }

  return (
    <Stack spacing={2}>
      {closed && <Alert severity="info">This term is closed. Its workflow can no longer be changed.</Alert>}
      {workflow.published && <PublishedSummary config={workflow.published} />}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="h2" component="h2">{workflow.draft ? 'Draft' : 'New draft'}</Typography>
            {workflow.draft && <Chip size="small" label={`Version ${workflow.draft.version}`} />}
          </Stack>
          <Typography color="text.secondary">
            Choose which predefined components apply to this term. Changes take effect for new projects only after you publish.
          </Typography>
          {message && <Alert severity={message.severity} role="status">{message.text}</Alert>}
          {catalog.map((component) => {
            const state = form[component.key]
            const properties = component.settingsSchema.properties ?? {}
            return (
              <Paper key={component.key} variant="outlined" sx={{ p: 2 }}>
                <Stack spacing={2}>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={state.enabled}
                        disabled={closed}
                        onChange={(e) => update(component.key, (s) => ({ ...s, enabled: e.target.checked }))}
                      />
                    }
                    label={<strong>{component.displayName}</strong>}
                  />
                  {component.description && <Typography variant="body2" color="text.secondary">{component.description}</Typography>}
                  {state.enabled &&
                    Object.entries(properties).map(([name, property]) => (
                      <SettingField
                        key={name}
                        name={name}
                        property={property}
                        value={state.values[name]}
                        error={errors[`${component.key}.${name}`]}
                        disabled={closed}
                        onChange={(value) => update(component.key, (s) => ({ ...s, values: { ...s.values, [name]: value } }))}
                      />
                    ))}
                </Stack>
              </Paper>
            )
          })}
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" disabled={closed || saving || !dirty} onClick={() => void save()}>
              Save draft
            </Button>
            <Button
              variant="contained"
              disabled={closed || saving || (!workflow.draft && !dirty)}
              onClick={() => (dirty ? void save().then((ok) => ok && setConfirm(true)) : setConfirm(true))}
            >
              Publish
            </Button>
          </Stack>
        </Stack>
      </Paper>
      <ConfirmDialog
        open={confirm}
        title="Publish workflow configuration"
        text="The published configuration is final and applies to projects created in this term from now on. Existing projects are not affected. To change it later, publish a new version."
        confirmLabel="Publish"
        onClose={() => setConfirm(false)}
        onConfirm={() => universityApi.publishWorkflow(term.id)}
        onDone={() => {
          setConfirm(false)
          setMessage({ severity: 'success', text: 'Configuration published.' })
          onChanged()
        }}
      />
    </Stack>
  )
}

export function TermWorkflowPage() {
  const { termId = '' } = useParams()
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((value) => value + 1), [])

  useEffect(() => {
    let current = true
    void Promise.all([universityApi.term(termId), universityApi.workflowCatalog(), universityApi.termWorkflow(termId)]).then(
      ([term, catalog, workflow]) => {
        if (!current) return
        const failed = [term, catalog, workflow].find((r) => !r.ok)
        if (failed && !failed.ok) setState({ status: 'error', message: describeFailure(failed) })
        else if (term.ok && catalog.ok && workflow.ok)
          setState({ status: 'ready', data: { term: term.data, catalog: catalog.data, workflow: workflow.data } })
      },
    )
    return () => {
      current = false
    }
  }, [termId, tick])

  return (
    <Stack spacing={2}>
      <PageHeader
        title="Term workflow"
        subtitle={state.status === 'ready' ? `${state.data.term.code} · ${state.data.term.name}` : undefined}
        action={<Button component={RouterLink} to={ROUTES.universityTerms}>Back to terms</Button>}
      />
      {state.status === 'loading' && (
        <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}>
          <CircularProgress aria-label="Loading" />
        </Box>
      )}
      {state.status === 'error' && (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={reload}>Retry</Button>}>
          {state.message}
        </Alert>
      )}
      {state.status === 'ready' && (
        <Editor key={`${state.data.term.id}:${state.data.workflow.published?.id ?? 'none'}`} data={state.data} onChanged={reload} />
      )}
    </Stack>
  )
}
