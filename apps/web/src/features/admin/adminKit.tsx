import { useState, type ReactNode } from 'react'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Stack,
  TablePagination,
  Typography,
} from '@mui/material'
import type { ApiResult } from '../auth/authTypes'
import { PAGE_SIZE, type ListState } from './adminHooks'
import { describeFailure } from './adminSchemas'

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, flexWrap: 'wrap' }}>
      <Box>
        <Typography variant="h1" component="h1">
          {title}
        </Typography>
        {subtitle && <Typography color="text.secondary">{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
  )
}

export function ListStatus({ list, emptyText }: { list: ListState<unknown>; emptyText: string }) {
  if (list.error) {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={list.reload}>
            Retry
          </Button>
        }
      >
        {list.error}
      </Alert>
    )
  }
  if (list.loading && !list.data) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}>
        <CircularProgress aria-label="Loading" />
      </Box>
    )
  }
  if (list.data && list.data.items.length === 0) {
    return (
      <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
        {emptyText}
      </Typography>
    )
  }
  return null
}

export function Pager({ list, page, onPage }: { list: ListState<unknown>; page: number; onPage: (page: number) => void }) {
  if (!list.data || list.data.total <= PAGE_SIZE) return null
  return (
    <TablePagination
      component="div"
      count={list.data.total}
      page={page - 1}
      rowsPerPage={PAGE_SIZE}
      rowsPerPageOptions={[PAGE_SIZE]}
      onPageChange={(_event, next) => onPage(next + 1)}
    />
  )
}

interface ConfirmProps {
  open: boolean
  title: string
  text: string
  confirmLabel: string
  onClose: () => void
  onConfirm: () => Promise<ApiResult<unknown>>
  onDone: () => void
}

export function ConfirmDialog({ open, title, text, confirmLabel, onClose, onConfirm, onDone }: ConfirmProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await onConfirm()
    setBusy(false)
    if (result.ok) onDone()
    else setError(describeFailure(result))
  }
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <DialogContentText>{text}</DialogContentText>
        {error && (
          <Alert severity="error" role="alert" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="contained" onClick={() => void run()} disabled={busy}>
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

interface FormDialogProps {
  open: boolean
  title: string
  submitLabel: string
  onClose: () => void
  onSubmit: () => void
  submitting: boolean
  error: string | null
  children: ReactNode
}

export function FormDialog({ open, title, submitLabel, onClose, onSubmit, submitting, error, children }: FormDialogProps) {
  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} maxWidth="sm" fullWidth>
      <form noValidate onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {error && (
              <Alert severity="error" role="alert">
                {error}
              </Alert>
            )}
            {children}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={submitting}>
            {submitLabel}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
