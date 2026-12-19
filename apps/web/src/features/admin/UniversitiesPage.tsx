import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
  Typography,
} from '@mui/material'
import { platformApi, type UniversityRecord, type UserRecord } from './adminApi'
import {
  describeFailure,
  renameSchema,
  universitySchema,
  type RenameValues,
  type UniversityValues,
} from './adminSchemas'
import { ConfirmDialog, FormDialog, ListStatus, PageHeader, Pager } from './adminKit'
import { PAGE_SIZE, useList } from './adminHooks'
import { AccountsTable, CreateAccountDialog, EditAccountDialog, ResetPasswordDialog } from './AccountParts'

function CreateUniversityDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm<UniversityValues>({
    resolver: zodResolver(universitySchema),
    defaultValues: { code: '', name: '', admin: { email: '', fullName: '', initialPassword: '' } },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    setError(null)
    const result = await platformApi.createUniversity(values)
    if (result.ok) onDone()
    else setError(describeFailure(result))
  })
  return (
    <FormDialog open={open} title="New university" submitLabel="Create" onClose={onClose} onSubmit={() => void submit()} submitting={isSubmitting} error={error}>
      <TextField label="Code" {...form.register('code')} error={Boolean(errors.code)} helperText={errors.code?.message ?? 'Unique short identifier, for example hust'} />
      <TextField label="Name" {...form.register('name')} error={Boolean(errors.name)} helperText={errors.name?.message} />
      <Typography variant="subtitle2">First University Administrator</Typography>
      <TextField label="Admin full name" autoComplete="off" {...form.register('admin.fullName')} error={Boolean(errors.admin?.fullName)} helperText={errors.admin?.fullName?.message} />
      <TextField label="Admin email" type="email" autoComplete="off" {...form.register('admin.email')} error={Boolean(errors.admin?.email)} helperText={errors.admin?.email?.message} />
      <TextField
        label="Initial password"
        type="password"
        autoComplete="new-password"
        {...form.register('admin.initialPassword')}
        error={Boolean(errors.admin?.initialPassword)}
        helperText={errors.admin?.initialPassword?.message ?? 'Temporary password (15-128 characters). The admin must change it at first sign-in.'}
      />
    </FormDialog>
  )
}

function RenameDialog({ university, onClose, onDone }: { university: UniversityRecord; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm<RenameValues>({ resolver: zodResolver(renameSchema), defaultValues: { name: university.name } })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    if (!university) return
    const result = await platformApi.renameUniversity(university.id, values.name)
    if (result.ok) onDone()
    else setError(describeFailure(result))
  })
  return (
    <FormDialog open title="Rename university" submitLabel="Save" onClose={onClose} onSubmit={() => void submit()} submitting={isSubmitting} error={error}>
      <TextField label="Name" {...form.register('name')} error={Boolean(errors.name)} helperText={errors.name?.message} />
    </FormDialog>
  )
}

function AdminsDialog({ university, onClose }: { university: UniversityRecord; onClose: () => void }) {
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<UserRecord | null>(null)
  const [resetting, setResetting] = useState<UserRecord | null>(null)
  const [toggling, setToggling] = useState<UserRecord | null>(null)
  const id = university.id
  const list = useList(() => platformApi.admins(id, { page, pageSize: PAGE_SIZE }), [id, page])
  const done = (close: () => void) => () => {
    close()
    list.reload()
  }
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>University administrators: {university.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Stack direction="row" sx={{ justifyContent: 'flex-end' }}>
            <Button variant="contained" onClick={() => setCreating(true)}>New administrator</Button>
          </Stack>
          <ListStatus list={list} emptyText="No administrators." />
          {list.data && list.data.items.length > 0 && (
            <AccountsTable items={list.data.items} showRole={false} onEdit={setEditing} onReset={setResetting} onToggle={setToggling} />
          )}
          <Pager list={list} page={page} onPage={setPage} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
      {creating && (
        <CreateAccountDialog
          open
          title="New university administrator"
          withRole={false}
          onClose={() => setCreating(false)}
          onDone={done(() => setCreating(false))}
          onSubmit={(values) => platformApi.createAdmin(id, { email: values.email, fullName: values.fullName, initialPassword: values.initialPassword })}
        />
      )}
      {editing && <EditAccountDialog open user={editing} onClose={() => setEditing(null)} onDone={done(() => setEditing(null))} onSubmit={(userId, values) => platformApi.updateAdmin(userId, values)} />}
      {resetting && <ResetPasswordDialog open user={resetting} onClose={() => setResetting(null)} onDone={done(() => setResetting(null))} onSubmit={(userId, password) => platformApi.resetAdminPassword(userId, password)} />}
      <ConfirmDialog
        open={toggling !== null}
        title={toggling?.isActive ? 'Deactivate administrator' : 'Activate administrator'}
        text={toggling?.isActive ? `${toggling.fullName} will be signed out everywhere and cannot sign in until reactivated.` : `${toggling?.fullName ?? ''} will be able to sign in again.`}
        confirmLabel={toggling?.isActive ? 'Deactivate' : 'Activate'}
        onClose={() => setToggling(null)}
        onConfirm={() => platformApi.setAdminActive(toggling!.id, !toggling!.isActive)}
        onDone={done(() => setToggling(null))}
      />
    </Dialog>
  )
}

export function UniversitiesPage() {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<UniversityRecord | null>(null)
  const [managing, setManaging] = useState<UniversityRecord | null>(null)
  const [toggling, setToggling] = useState<UniversityRecord | null>(null)
  const list = useList(
    () => platformApi.universities({ page, pageSize: PAGE_SIZE, search: search.trim(), status }),
    [page, search, status],
  )
  const done = (close: () => void) => () => {
    close()
    list.reload()
  }

  return (
    <Stack spacing={2}>
      <PageHeader
        title="Universities"
        subtitle="Partner universities and their administrators. Academic data of a university is not visible here."
        action={<Button variant="contained" onClick={() => setCreating(true)}>New university</Button>}
      />
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField label="Search code or name" size="small" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} sx={{ flexGrow: 1 }} />
          <TextField select label="Status" size="small" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }} sx={{ minWidth: 140 }}>
            <MenuItem value="">All</MenuItem>
            <MenuItem value="active">Active</MenuItem>
            <MenuItem value="inactive">Inactive</MenuItem>
          </TextField>
        </Stack>
      </Paper>
      <ListStatus list={list} emptyText="No universities match the current filters." />
      {list.data && list.data.items.length > 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" aria-label="Universities">
            <TableHead>
              <TableRow>
                <TableCell>Code</TableCell>
                <TableCell>Name</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.data.items.map((university) => (
                <TableRow key={university.id} hover>
                  <TableCell>{university.code}</TableCell>
                  <TableCell>{university.name}</TableCell>
                  <TableCell>
                    <Chip size="small" label={university.isActive ? 'Active' : 'Inactive'} color={university.isActive ? 'success' : 'default'} />
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    <Button size="small" onClick={() => setManaging(university)}>Administrators</Button>
                    <Button size="small" onClick={() => setRenaming(university)}>Rename</Button>
                    <Button size="small" color={university.isActive ? 'error' : 'primary'} onClick={() => setToggling(university)}>
                      {university.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Pager list={list} page={page} onPage={setPage} />

      {creating && <CreateUniversityDialog open onClose={() => setCreating(false)} onDone={done(() => setCreating(false))} />}
      {renaming && <RenameDialog university={renaming} onClose={() => setRenaming(null)} onDone={done(() => setRenaming(null))} />}
      {managing && <AdminsDialog university={managing} onClose={() => setManaging(null)} />}
      <ConfirmDialog
        open={toggling !== null}
        title={toggling?.isActive ? 'Deactivate university' : 'Activate university'}
        text={
          toggling?.isActive
            ? `All users of ${toggling.name} will be signed out and cannot sign in until it is reactivated. Data is kept.`
            : `${toggling?.name ?? ''} and its users will be able to sign in again.`
        }
        confirmLabel={toggling?.isActive ? 'Deactivate' : 'Activate'}
        onClose={() => setToggling(null)}
        onConfirm={() => platformApi.setUniversityActive(toggling!.id, !toggling!.isActive)}
        onDone={done(() => setToggling(null))}
      />
    </Stack>
  )
}
