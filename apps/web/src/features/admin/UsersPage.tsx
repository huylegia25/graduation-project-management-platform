import { useState } from 'react'
import { Button, MenuItem, Paper, Stack, TextField } from '@mui/material'
import { universityApi, type UserRecord } from './adminApi'
import { ConfirmDialog, ListStatus, PageHeader, Pager } from './adminKit'
import { PAGE_SIZE, useList } from './adminHooks'
import { AccountsTable, CreateAccountDialog, EditAccountDialog, ResetPasswordDialog } from './AccountParts'

export function UsersPage() {
  const [search, setSearch] = useState('')
  const [role, setRole] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<UserRecord | null>(null)
  const [resetting, setResetting] = useState<UserRecord | null>(null)
  const [toggling, setToggling] = useState<UserRecord | null>(null)

  const list = useList(
    () => universityApi.users({ page, pageSize: PAGE_SIZE, search: search.trim(), role, status }),
    [page, search, role, status],
  )
  const done = (close: () => void) => () => {
    close()
    list.reload()
  }

  return (
    <Stack spacing={2}>
      <PageHeader
        title="Lecturers & students"
        subtitle="Manage the accounts of your university."
        action={<Button variant="contained" onClick={() => setCreating(true)}>New account</Button>}
      />
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField
            label="Search name or email"
            size="small"
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(1) }}
            sx={{ flexGrow: 1 }}
          />
          <TextField select label="Role" size="small" value={role} onChange={(event) => { setRole(event.target.value); setPage(1) }} sx={{ minWidth: 140 }}>
            <MenuItem value="">All</MenuItem>
            <MenuItem value="LECTURER">Lecturer</MenuItem>
            <MenuItem value="STUDENT">Student</MenuItem>
          </TextField>
          <TextField select label="Status" size="small" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }} sx={{ minWidth: 140 }}>
            <MenuItem value="">All</MenuItem>
            <MenuItem value="active">Active</MenuItem>
            <MenuItem value="inactive">Inactive</MenuItem>
          </TextField>
        </Stack>
      </Paper>
      <ListStatus list={list} emptyText="No accounts match the current filters." />
      {list.data && list.data.items.length > 0 && (
        <AccountsTable items={list.data.items} showRole onEdit={setEditing} onReset={setResetting} onToggle={setToggling} />
      )}
      <Pager list={list} page={page} onPage={setPage} />

      {creating && (
      <CreateAccountDialog
        open
        title="New lecturer or student"
        withRole
        onClose={() => setCreating(false)}
        onDone={done(() => setCreating(false))}
        onSubmit={(values) => universityApi.createUser(values)}
      />
      )}
      {editing && (
      <EditAccountDialog
        open
        user={editing}
        onClose={() => setEditing(null)}
        onDone={done(() => setEditing(null))}
        onSubmit={(id, values) => universityApi.updateUser(id, values)}
      />
      )}
      {resetting && (
      <ResetPasswordDialog
        open
        user={resetting}
        onClose={() => setResetting(null)}
        onDone={done(() => setResetting(null))}
        onSubmit={(id, password) => universityApi.resetUserPassword(id, password)}
      />
      )}
      <ConfirmDialog
        open={toggling !== null}
        title={toggling?.isActive ? 'Deactivate account' : 'Activate account'}
        text={
          toggling?.isActive
            ? `${toggling.fullName} will be signed out everywhere and cannot sign in until reactivated. Academic history is kept.`
            : `${toggling?.fullName ?? ''} will be able to sign in again.`
        }
        confirmLabel={toggling?.isActive ? 'Deactivate' : 'Activate'}
        onClose={() => setToggling(null)}
        onConfirm={() => universityApi.setUserActive(toggling!.id, !toggling!.isActive)}
        onDone={done(() => setToggling(null))}
      />
    </Stack>
  )
}
