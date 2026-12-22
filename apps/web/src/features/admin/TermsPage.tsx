import { useState } from 'react'
import { Link as RouterLink } from 'react-router'
import { ROUTES } from '../auth/roles'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  Button,
  Chip,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
} from '@mui/material'
import { universityApi, type TermRecord } from './adminApi'
import { describeFailure, termSchema, type TermValues } from './adminSchemas'
import { FormDialog, ListStatus, PageHeader, Pager } from './adminKit'
import { PAGE_SIZE, useList } from './adminHooks'

const STATUS_LABEL = { PLANNED: 'Planned', ACTIVE: 'Active', CLOSED: 'Closed' } as const
const STATUS_COLOR = { PLANNED: 'default', ACTIVE: 'success', CLOSED: 'warning' } as const

interface TermDialogProps {
  open: boolean
  term: TermRecord | null
  onClose: () => void
  onDone: () => void
}

function TermDialog({ open, term, onClose, onDone }: TermDialogProps) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm<TermValues>({
    resolver: zodResolver(termSchema),
    defaultValues: term
      ? { code: term.code, name: term.name, startDate: term.startDate, endDate: term.endDate, status: term.status }
      : { code: '', name: '', startDate: '', endDate: '', status: 'PLANNED' },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    setError(null)
    const result = term
      ? await universityApi.updateTerm(term.id, {
          name: values.name,
          startDate: values.startDate,
          endDate: values.endDate,
          status: values.status,
        })
      : await universityApi.createTerm(values)
    if (result.ok) onDone()
    else setError(describeFailure(result))
  })
  return (
    <FormDialog
      open={open}
      title={term ? 'Edit academic term' : 'New academic term'}
      submitLabel={term ? 'Save' : 'Create'}
      onClose={onClose}
      onSubmit={() => void submit()}
      submitting={isSubmitting}
      error={error}
    >
      <TextField
        label="Code"
        disabled={term !== null}
        {...form.register('code')}
        error={Boolean(errors.code)}
        helperText={errors.code?.message ?? (term ? 'The code cannot be changed.' : 'For example 2026-1')}
      />
      <TextField label="Name" {...form.register('name')} error={Boolean(errors.name)} helperText={errors.name?.message} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField label="Start date" type="date" fullWidth slotProps={{ inputLabel: { shrink: true } }} {...form.register('startDate')} error={Boolean(errors.startDate)} helperText={errors.startDate?.message} />
        <TextField label="End date" type="date" fullWidth slotProps={{ inputLabel: { shrink: true } }} {...form.register('endDate')} error={Boolean(errors.endDate)} helperText={errors.endDate?.message} />
      </Stack>
      <TextField select label="Status" defaultValue={term?.status ?? 'PLANNED'} {...form.register('status')} error={Boolean(errors.status)}>
        <MenuItem value="PLANNED">Planned</MenuItem>
        <MenuItem value="ACTIVE">Active</MenuItem>
        <MenuItem value="CLOSED">Closed</MenuItem>
      </TextField>
    </FormDialog>
  )
}

export function TermsPage() {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [dialog, setDialog] = useState<{ term: TermRecord | null } | null>(null)
  const list = useList(
    () => universityApi.terms({ page, pageSize: PAGE_SIZE, search: search.trim(), status }),
    [page, search, status],
  )

  return (
    <Stack spacing={2}>
      <PageHeader
        title="Academic terms"
        subtitle="Terms of your university. Open Workflow to configure the activities for a term."
        action={<Button variant="contained" onClick={() => setDialog({ term: null })}>New term</Button>}
      />
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField label="Search code or name" size="small" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} sx={{ flexGrow: 1 }} />
          <TextField select label="Status" size="small" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }} sx={{ minWidth: 140 }}>
            <MenuItem value="">All</MenuItem>
            <MenuItem value="PLANNED">Planned</MenuItem>
            <MenuItem value="ACTIVE">Active</MenuItem>
            <MenuItem value="CLOSED">Closed</MenuItem>
          </TextField>
        </Stack>
      </Paper>
      <ListStatus list={list} emptyText="No academic terms yet." />
      {list.data && list.data.items.length > 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" aria-label="Academic terms">
            <TableHead>
              <TableRow>
                <TableCell>Code</TableCell>
                <TableCell>Name</TableCell>
                <TableCell>Start</TableCell>
                <TableCell>End</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.data.items.map((term) => (
                <TableRow key={term.id} hover>
                  <TableCell>{term.code}</TableCell>
                  <TableCell>{term.name}</TableCell>
                  <TableCell>{term.startDate}</TableCell>
                  <TableCell>{term.endDate}</TableCell>
                  <TableCell>
                    <Chip size="small" label={STATUS_LABEL[term.status]} color={STATUS_COLOR[term.status]} />
                  </TableCell>
                  <TableCell align="right">
                    <Button size="small" component={RouterLink} to={`${ROUTES.universityTerms}/${term.id}/workflow`}>Workflow</Button>
                    <Button size="small" onClick={() => setDialog({ term })}>Edit</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Pager list={list} page={page} onPage={setPage} />
      {dialog && (
        <TermDialog
          open
          term={dialog.term}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null)
            list.reload()
          }}
        />
      )}
    </Stack>
  )
}
