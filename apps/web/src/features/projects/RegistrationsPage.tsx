import { useEffect, useState } from 'react'
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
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
import { useAuth } from '../auth/authContext'
import { formatDateTime, PAGE_SIZE, useList } from '../admin/adminHooks'
import { ListStatus, PageHeader, Pager } from '../admin/adminKit'
import { universityApi } from '../admin/adminApi'
import {
  describeProjectFailure,
  registrationsApi,
  type RegistrationDetail,
  type RegistrationOptions,
  type RegistrationStatus,
  type ReviewDecision,
} from './projectsApi'

const REGISTRATION_LABEL: Record<RegistrationStatus, string> = {
  PENDING: 'Pending',
  REVISION_REQUESTED: 'Revision requested',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
}
const REGISTRATION_COLOR = {
  PENDING: 'info',
  REVISION_REQUESTED: 'warning',
  APPROVED: 'success',
  REJECTED: 'error',
  WITHDRAWN: 'default',
} as const

const EVENT_LABEL: Record<string, string> = {
  SUBMITTED: 'Submitted',
  RESUBMITTED: 'Resubmitted',
  REVISION_REQUESTED: 'Revision requested',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
}

const MEMBER_COLOR = { PENDING: 'warning', CONFIRMED: 'success', DECLINED: 'error' } as const

interface Lecturer {
  id: string
  fullName: string
}

function NewRegistrationDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [options, setOptions] = useState<RegistrationOptions | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [termId, setTermId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [lecturerId, setLecturerId] = useState('')
  const [memberIds, setMemberIds] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let current = true
    void registrationsApi.options().then((result) => {
      if (!current) return
      if (result.ok) setOptions(result.data)
      else setLoadError(describeProjectFailure(result))
    })
    return () => {
      current = false
    }
  }, [])

  const term = options?.terms.find((t) => t.id === termId)
  const submit = async () => {
    if (!term || !title.trim() || !description.trim()) {
      setError('Choose a term and enter a title and a description.')
      return
    }
    if (term.requireLecturerPreference && !lecturerId) {
      setError('This term requires a preferred lecturer.')
      return
    }
    setBusy(true)
    setError(null)
    const result = await registrationsApi.submit({
      termId,
      title,
      description,
      ...(lecturerId ? { preferredLecturerId: lecturerId } : {}),
      ...(memberIds.length > 0 ? { memberStudentIds: memberIds } : {}),
    })
    setBusy(false)
    if (result.ok) onDone()
    else setError(describeProjectFailure(result))
  }

  const available = options?.terms.filter((t) => t.available) ?? []
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New topic registration</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {loadError && <Alert severity="error">{loadError}</Alert>}
          {!options && !loadError && <CircularProgress aria-label="Loading" />}
          {options?.graduated && (
            <Alert severity="info">You have completed a graduation project and cannot register for another.</Alert>
          )}
          {options && !options.graduated && available.length === 0 && (
            <Alert severity="info">
              No term currently accepts online topic registration. Ask your university administrator.
            </Alert>
          )}
          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}
          {options && !options.graduated && available.length > 0 && (
            <>
              <TextField select label="Academic term" value={termId} onChange={(e) => setTermId(e.target.value)}>
                {available.map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {t.name} (workflow v{t.workflowVersion})
                  </MenuItem>
                ))}
              </TextField>
              <TextField label="Topic title" value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 255 } }} />
              <TextField label="Description" multiline minRows={3} value={description} onChange={(e) => setDescription(e.target.value)} slotProps={{ htmlInput: { maxLength: 4000 } }} />
              <TextField
                select
                label="Preferred lecturer"
                value={lecturerId}
                onChange={(e) => setLecturerId(e.target.value)}
                helperText={term?.requireLecturerPreference ? 'Required for this term.' : 'Optional.'}
              >
                {!term?.requireLecturerPreference && <MenuItem value="">No preference</MenuItem>}
                {options.lecturers.map((l) => (
                  <MenuItem key={l.id} value={l.id}>
                    {l.fullName}
                  </MenuItem>
                ))}
              </TextField>
              <Autocomplete
                multiple
                disableCloseOnSelect
                options={options.students}
                value={options.students.filter((s) => memberIds.includes(s.id))}
                getOptionLabel={(s) => `${s.fullName} (${s.email})`}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_, selected) => setMemberIds(selected.slice(0, 4).map((s) => s.id))}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Group members (optional)"
                    helperText="You are the group representative. Each member must confirm before approval. Up to 4 members."
                  />
                )}
              />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || available.length === 0 || !!options?.graduated}>
          Submit registration
        </Button>
      </DialogActions>
    </Dialog>
  )
}

interface DetailProps {
  id: string
  role: 'STUDENT' | 'LECTURER' | 'UNIVERSITY_ADMIN'
  onClose: () => void
  onChanged: () => void
}

function RegistrationDialog({ id, role, onClose, onChanged }: DetailProps) {
  const [tick, setTick] = useState(0)
  const [detail, setDetail] = useState<RegistrationDetail | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [options, setOptions] = useState<RegistrationOptions | null>(null)
  const [lecturers, setLecturers] = useState<Lecturer[]>([])
  const [comment, setComment] = useState('')
  const [supervisorId, setSupervisorId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [preferredId, setPreferredId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmWithdraw, setConfirmWithdraw] = useState(false)

  useEffect(() => {
    let current = true
    void registrationsApi.get(id).then((result) => {
      if (!current) return
      if (result.ok) {
        setDetail(result.data)
        setTitle(result.data.title)
        setDescription(result.data.description)
        setPreferredId(result.data.preferredLecturer?.id ?? '')
        setSupervisorId(result.data.preferredLecturer?.id ?? '')
        setLoadError(null)
      } else setLoadError(describeProjectFailure(result))
    })
    return () => {
      current = false
    }
  }, [id, tick])

  useEffect(() => {
    let current = true
    if (role === 'UNIVERSITY_ADMIN') {
      void universityApi.users({ role: 'LECTURER', status: 'active', pageSize: 100 }).then((result) => {
        if (current && result.ok) setLecturers(result.data.items)
      })
    } else if (role === 'STUDENT') {
      void registrationsApi.options().then((result) => {
        if (current && result.ok) setOptions(result.data)
      })
    }
    return () => {
      current = false
    }
  }, [role])

  const act = async (run: () => Promise<{ ok: boolean }>, done: string) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    const result = await run()
    setBusy(false)
    if (result.ok) {
      setMessage(done)
      setComment('')
      setTick((v) => v + 1)
      onChanged()
    } else {
      setError(describeProjectFailure(result as Parameters<typeof describeProjectFailure>[0]))
    }
  }

  const review = (decision: ReviewDecision) => {
    if (decision !== 'APPROVE' && !comment.trim()) {
      setError('A comment is required to reject or request a revision.')
      return
    }
    if (decision === 'APPROVE' && role === 'UNIVERSITY_ADMIN' && !supervisorId) {
      setError('Choose the supervising lecturer.')
      return
    }
    void act(
      () =>
        registrationsApi.review(id, {
          decision,
          ...(comment.trim() ? { comment: comment.trim() } : {}),
          ...(decision === 'APPROVE' && role === 'UNIVERSITY_ADMIN' ? { supervisorId } : {}),
        }),
      decision === 'APPROVE' ? 'Approved. The project was created.' : 'Decision recorded.',
    )
  }

  const resubmit = () => {
    if (!title.trim() || !description.trim()) {
      setError('Enter a title and a description.')
      return
    }
    if (detail?.rules.requireLecturerPreference && !preferredId) {
      setError('This workflow requires a preferred lecturer.')
      return
    }
    void act(
      () =>
        registrationsApi.resubmit(id, {
          title,
          description,
          ...(preferredId ? { preferredLecturerId: preferredId } : {}),
        }),
      'Resubmitted for review.',
    )
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>Registration</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {loadError && <Alert severity="error">{loadError}</Alert>}
          {!detail && !loadError && <CircularProgress aria-label="Loading" />}
          {message && <Alert severity="success">{message}</Alert>}
          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}
          {detail && (
            <>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                <Typography variant="h2" component="h2">
                  {detail.title}
                </Typography>
                <Chip size="small" label={REGISTRATION_LABEL[detail.status]} color={REGISTRATION_COLOR[detail.status]} />
                <Chip
                  size="small"
                  variant="outlined"
                  label={`Workflow v${detail.workflowVersion}${detail.workflowStatus === 'SUPERSEDED' ? ' (superseded, still applies)' : ''}`}
                />
              </Stack>
              <Typography sx={{ whiteSpace: 'pre-wrap' }}>{detail.description}</Typography>
              <Typography color="text.secondary" variant="body2">
                Representative: {detail.student.fullName} ({detail.student.email}) · Term: {detail.term.name} · Preferred lecturer:{' '}
                {detail.preferredLecturer?.fullName ?? 'none'} · Lecturer approval{' '}
                {detail.rules.lecturerApprovalRequired ? 'required' : 'not required (admin reviews)'}
              </Typography>

              <Box component="section" aria-label="Members">
                <Typography variant="subtitle2">
                  {detail.members.length > 1 ? `Group members (${detail.members.length})` : 'Student'}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', gap: 1 }}>
                  {detail.members.map((m) => (
                    <Chip
                      key={m.id}
                      size="small"
                      color={MEMBER_COLOR[m.status]}
                      variant="outlined"
                      label={`${m.fullName}${m.isRepresentative ? ' (representative)' : ''} · ${m.status.toLowerCase()}`}
                    />
                  ))}
                </Stack>
              </Box>

              {role === 'STUDENT' && detail.canRespond && (
                <Alert
                  severity="info"
                  action={
                    <Stack direction="row" spacing={1}>
                      <Button size="small" variant="contained" disabled={busy} onClick={() => void act(() => registrationsApi.respond(id, { decision: 'CONFIRM' }), 'Participation confirmed.')}>
                        Confirm
                      </Button>
                      <Button size="small" color="error" disabled={busy} onClick={() => void act(() => registrationsApi.respond(id, { decision: 'DECLINE' }), 'Participation declined.')}>
                        Decline
                      </Button>
                    </Stack>
                  }
                >
                  You were added to this group registration. Confirm your participation.
                </Alert>
              )}

              {role !== 'STUDENT' && detail.status === 'PENDING' && !detail.allMembersConfirmed && (
                <Alert severity="warning">Approval is blocked until every group member confirms.</Alert>
              )}

              <Box component="section" aria-label="History">
                <Typography variant="subtitle2">History</Typography>
                <Stack spacing={1} sx={{ mt: 1 }}>
                  {detail.events.map((event) => (
                    <Paper key={event.id} variant="outlined" sx={{ p: 1.5 }}>
                      <Typography variant="body2">
                        <strong>{EVENT_LABEL[event.type] ?? event.type}</strong> by {event.actor.fullName} ·{' '}
                        {formatDateTime(event.createdAt)}
                      </Typography>
                      {event.title && <Typography variant="body2">Title: {event.title}</Typography>}
                      {event.comment && (
                        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                          Comment: {event.comment}
                        </Typography>
                      )}
                    </Paper>
                  ))}
                </Stack>
              </Box>

              {role === 'STUDENT' && detail.canWithdraw && detail.status === 'REVISION_REQUESTED' && (
                <Stack spacing={2} component="section" aria-label="Resubmit">
                  <Typography variant="subtitle2">Revise and resubmit</Typography>
                  <TextField label="Topic title" value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 255 } }} />
                  <TextField label="Description" multiline minRows={3} value={description} onChange={(e) => setDescription(e.target.value)} slotProps={{ htmlInput: { maxLength: 4000 } }} />
                  <TextField select label="Preferred lecturer" value={preferredId} onChange={(e) => setPreferredId(e.target.value)}>
                    {!detail.rules.requireLecturerPreference && <MenuItem value="">No preference</MenuItem>}
                    {[...(detail.preferredLecturer ? [detail.preferredLecturer] : []), ...(options?.lecturers ?? []).filter((l) => l.id !== detail.preferredLecturer?.id)].map((l) => (
                      <MenuItem key={l.id} value={l.id}>
                        {l.fullName}
                      </MenuItem>
                    ))}
                  </TextField>
                  <Box>
                    <Button variant="contained" onClick={resubmit} disabled={busy}>
                      Resubmit
                    </Button>
                  </Box>
                </Stack>
              )}

              {detail.canReview && role !== 'STUDENT' && (
                <Stack spacing={2} component="section" aria-label="Review">
                  <Typography variant="subtitle2">Review</Typography>
                  {detail.termExpired && <Alert severity="info">The academic term has ended. Approval is unavailable.</Alert>}
                  {role === 'UNIVERSITY_ADMIN' && (
                    <TextField select label="Supervising lecturer" value={supervisorId} onChange={(e) => setSupervisorId(e.target.value)}>
                      {lecturers.map((l) => (
                        <MenuItem key={l.id} value={l.id}>
                          {l.fullName}
                        </MenuItem>
                      ))}
                    </TextField>
                  )}
                  <TextField label="Comment" multiline minRows={2} value={comment} onChange={(e) => setComment(e.target.value)} helperText="Required to reject or request a revision." slotProps={{ htmlInput: { maxLength: 2000 } }} />
                  <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
                    <Button variant="contained" onClick={() => review('APPROVE')} disabled={busy || detail.termExpired}>
                      Approve
                    </Button>
                    <Button variant="outlined" color="warning" onClick={() => review('REQUEST_REVISION')} disabled={busy}>
                      Request revision
                    </Button>
                    <Button variant="outlined" color="error" onClick={() => review('REJECT')} disabled={busy}>
                      Reject
                    </Button>
                  </Stack>
                </Stack>
              )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        {detail?.canWithdraw && role === 'STUDENT' && (
          <Button color="error" disabled={busy} onClick={() => setConfirmWithdraw(true)} sx={{ mr: 'auto' }}>
            Withdraw registration
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
      {confirmWithdraw && (
        <Dialog open onClose={() => setConfirmWithdraw(false)}>
          <DialogTitle>Withdraw this registration?</DialogTitle>
          <DialogContent>
            <Typography>
              The whole {detail && detail.members.length > 1 ? 'group ' : ''}registration will be withdrawn for every member. It stays in the
              history and cannot be approved afterwards. You may register again.
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirmWithdraw(false)}>Keep registration</Button>
            <Button
              color="error"
              variant="contained"
              onClick={() => {
                setConfirmWithdraw(false)
                void act(() => registrationsApi.withdraw(id, {}), 'Registration withdrawn.')
              }}
            >
              Withdraw
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Dialog>
  )
}

/** Registrations for the signed-in role: students submit, lecturers and admins review. */
export function RegistrationsPage() {
  const { state } = useAuth()
  const role = state.status === 'anonymous' ? null : state.user.role
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [graduated, setGraduated] = useState(false)
  useEffect(() => {
    if (role !== 'STUDENT') return
    let current = true
    void registrationsApi.options().then((result) => {
      if (current && result.ok) setGraduated(result.data.graduated)
    })
    return () => {
      current = false
    }
  }, [role])
  const list = useList(
    () => registrationsApi.list({ page, pageSize: PAGE_SIZE, status }),
    [page, status],
  )
  if (role !== 'STUDENT' && role !== 'LECTURER' && role !== 'UNIVERSITY_ADMIN') return null

  const subtitle =
    role === 'STUDENT'
      ? 'Your topic registrations. Each one is tied to the workflow version published when you submitted it.'
      : role === 'LECTURER'
        ? 'Registrations that name you as preferred lecturer.'
        : 'All topic registrations of your university.'
  return (
    <Stack spacing={2}>
      <PageHeader
        title="Topic registrations"
        subtitle={subtitle}
        action={
          role === 'STUDENT' ? (
            <Button variant="contained" onClick={() => setCreating(true)} disabled={graduated}>
              New registration
            </Button>
          ) : undefined
        }
      />
      {graduated && (
        <Alert severity="info">
          Graduation completed: you have finished a graduation project. Your records stay available read-only and new registrations are disabled.
        </Alert>
      )}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <TextField select label="Status" size="small" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} sx={{ minWidth: 200 }}>
          <MenuItem value="">All</MenuItem>
          {Object.entries(REGISTRATION_LABEL).map(([value, label]) => (
            <MenuItem key={value} value={value}>
              {label}
            </MenuItem>
          ))}
        </TextField>
      </Paper>
      <ListStatus list={list} emptyText="No registrations yet." />
      {list.data && list.data.items.length > 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" aria-label="Registrations">
            <TableHead>
              <TableRow>
                <TableCell>Title</TableCell>
                {role !== 'STUDENT' && <TableCell>Student</TableCell>}
                <TableCell>Term</TableCell>
                <TableCell>Preferred lecturer</TableCell>
                <TableCell>Workflow</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.data.items.map((row) => (
                <TableRow key={row.id} hover>
                  <TableCell>{row.title}</TableCell>
                  {role !== 'STUDENT' && <TableCell>{row.student.fullName}</TableCell>}
                  <TableCell>{row.term.name}</TableCell>
                  <TableCell>{row.preferredLecturer?.fullName ?? '—'}</TableCell>
                  <TableCell>v{row.workflowVersion}</TableCell>
                  <TableCell>
                    <Chip size="small" label={REGISTRATION_LABEL[row.status]} color={REGISTRATION_COLOR[row.status]} />
                  </TableCell>
                  <TableCell align="right">
                    <Button size="small" onClick={() => setSelected(row.id)}>
                      {row.canReview ? 'Review' : 'View'}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <Pager list={list} page={page} onPage={setPage} />
      {creating && (
        <NewRegistrationDialog
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false)
            list.reload()
          }}
        />
      )}
      {selected && <RegistrationDialog id={selected} role={role} onClose={() => setSelected(null)} onChanged={list.reload} />}
    </Stack>
  )
}
