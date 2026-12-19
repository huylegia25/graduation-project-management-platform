import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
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
  Button,
} from '@mui/material'
import type { ApiResult } from '../auth/authTypes'
import type { UserRecord } from './adminApi'
import {
  accountSchema,
  describeFailure,
  editAccountSchema,
  lecturerStudentSchema,
  resetPasswordSchema,
  type EditAccountValues,
  type LecturerStudentValues,
  type ResetPasswordValues,
} from './adminSchemas'
import { FormDialog } from './adminKit'
import { formatDateTime } from './adminHooks'

const TEMP_PASSWORD_HELP =
  'Temporary password (15-128 characters). The user must change it at first sign-in.'

interface DialogBase {
  open: boolean
  onClose: () => void
  onDone: () => void
}

interface CreateProps extends DialogBase {
  title: string
  withRole: boolean
  onSubmit: (values: LecturerStudentValues) => Promise<ApiResult<unknown>>
}

export function CreateAccountDialog({ open, onClose, onDone, title, withRole, onSubmit }: CreateProps) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm<LecturerStudentValues>({
    resolver: zodResolver(withRole ? lecturerStudentSchema : accountSchema) as never,
    defaultValues: { email: '', fullName: '', initialPassword: '', role: 'STUDENT' },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    setError(null)
    const result = await onSubmit(values)
    if (result.ok) onDone()
    else setError(describeFailure(result))
  })
  return (
    <FormDialog open={open} title={title} submitLabel="Create" onClose={onClose} onSubmit={() => void submit()} submitting={isSubmitting} error={error}>
      {withRole && (
        <TextField select label="Role" defaultValue="STUDENT" {...form.register('role')} error={Boolean(errors.role)} helperText={errors.role?.message}>
          <MenuItem value="STUDENT">Student</MenuItem>
          <MenuItem value="LECTURER">Lecturer</MenuItem>
        </TextField>
      )}
      <TextField label="Full name" autoComplete="off" {...form.register('fullName')} error={Boolean(errors.fullName)} helperText={errors.fullName?.message} />
      <TextField label="Email" type="email" autoComplete="off" {...form.register('email')} error={Boolean(errors.email)} helperText={errors.email?.message} />
      <TextField
        label="Initial password"
        type="password"
        autoComplete="new-password"
        {...form.register('initialPassword')}
        error={Boolean(errors.initialPassword)}
        helperText={errors.initialPassword?.message ?? TEMP_PASSWORD_HELP}
      />
    </FormDialog>
  )
}

interface EditProps extends DialogBase {
  user: UserRecord | null
  onSubmit: (id: string, values: EditAccountValues) => Promise<ApiResult<unknown>>
}

export function EditAccountDialog({ open, onClose, onDone, user, onSubmit }: EditProps) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm<EditAccountValues>({
    resolver: zodResolver(editAccountSchema),
    defaultValues: { email: user?.email ?? '', fullName: user?.fullName ?? '' },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    if (!user) return
    setError(null)
    const result = await onSubmit(user.id, values)
    if (result.ok) onDone()
    else setError(describeFailure(result))
  })
  return (
    <FormDialog open={open} title="Edit account" submitLabel="Save" onClose={onClose} onSubmit={() => void submit()} submitting={isSubmitting} error={error}>
      <TextField label="Full name" {...form.register('fullName')} error={Boolean(errors.fullName)} helperText={errors.fullName?.message} />
      <TextField label="Email" type="email" {...form.register('email')} error={Boolean(errors.email)} helperText={errors.email?.message} />
    </FormDialog>
  )
}

interface ResetProps extends DialogBase {
  user: UserRecord | null
  onSubmit: (id: string, newPassword: string) => Promise<ApiResult<unknown>>
}

export function ResetPasswordDialog({ open, onClose, onDone, user, onSubmit }: ResetProps) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { newPassword: '' },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    if (!user) return
    setError(null)
    const result = await onSubmit(user.id, values.newPassword)
    if (result.ok) onDone()
    else setError(describeFailure(result))
  })
  return (
    <FormDialog
      open={open}
      title={`Reset password${user ? `: ${user.fullName}` : ''}`}
      submitLabel="Reset password"
      onClose={onClose}
      onSubmit={() => void submit()}
      submitting={isSubmitting}
      error={error}
    >
      <TextField
        label="Temporary password"
        type="password"
        autoComplete="new-password"
        {...form.register('newPassword')}
        error={Boolean(errors.newPassword)}
        helperText={errors.newPassword?.message ?? 'All sessions of the user end and a password change is required at next sign-in.'}
      />
    </FormDialog>
  )
}

const ROLE_TEXT: Record<UserRecord['role'], string> = {
  PLATFORM_ADMIN: 'Platform admin',
  UNIVERSITY_ADMIN: 'University admin',
  LECTURER: 'Lecturer',
  STUDENT: 'Student',
}

interface TableProps {
  items: UserRecord[]
  showRole: boolean
  onEdit: (user: UserRecord) => void
  onToggle: (user: UserRecord) => void
  onReset: (user: UserRecord) => void
}

export function AccountsTable({ items, showRole, onEdit, onToggle, onReset }: TableProps) {
  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small" aria-label="Accounts">
        <TableHead>
          <TableRow>
            <TableCell>Name</TableCell>
            <TableCell>Email</TableCell>
            {showRole && <TableCell>Role</TableCell>}
            <TableCell>Status</TableCell>
            <TableCell>Last sign-in</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map((user) => (
            <TableRow key={user.id} hover>
              <TableCell>{user.fullName}</TableCell>
              <TableCell>{user.email}</TableCell>
              {showRole && <TableCell>{ROLE_TEXT[user.role]}</TableCell>}
              <TableCell>
                <Stack direction="row" spacing={0.5}>
                  <Chip size="small" label={user.isActive ? 'Active' : 'Inactive'} color={user.isActive ? 'success' : 'default'} />
                  {user.mustChangePassword && <Chip size="small" variant="outlined" label="Password change pending" />}
                </Stack>
              </TableCell>
              <TableCell>{formatDateTime(user.lastLoginAt)}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                <Button size="small" onClick={() => onEdit(user)}>Edit</Button>
                <Button size="small" onClick={() => onReset(user)}>Reset password</Button>
                <Button size="small" color={user.isActive ? 'error' : 'primary'} onClick={() => onToggle(user)}>
                  {user.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  )
}
