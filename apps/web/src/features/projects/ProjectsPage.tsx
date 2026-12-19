import { useEffect, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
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
import { universityApi, type TermRecord, type UserRecord } from '../admin/adminApi'
import { describeProjectFailure, projectsApi, type ProjectDetail } from './projectsApi'

const SOURCE_LABEL = { ONLINE_REGISTRATION: 'Online registration', ADMIN_CREATED: 'Admin created' } as const

function ProjectDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [detail, setDetail] = useState<ProjectDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    void projectsApi.get(id).then((result) => {
      if (!current) return
      if (result.ok) setDetail(result.data)
      else setError(describeProjectFailure(result))
    })
    return () => {
      current = false
    }
  }, [id])
  const snapshot = detail?.workflowSnapshot
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Project</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {!detail && !error && <CircularProgress aria-label="Loading" />}
          {detail && (
            <>
              <Typography variant="h2" component="h2">
                {detail.title}
              </Typography>
              {detail.description && <Typography sx={{ whiteSpace: 'pre-wrap' }}>{detail.description}</Typography>}
              <Typography color="text.secondary" variant="body2">
                Term: {detail.term.name} · Status: {detail.status} · Source: {SOURCE_LABEL[detail.source]} · Created:{' '}
                {formatDateTime(detail.createdAt)}
              </Typography>
              <Typography variant="body2">
                Student: {detail.students.map((s) => `${s.fullName} (${s.email})`).join(', ')}
              </Typography>
              <Typography variant="body2">
                Supervisor(s): {detail.supervisors.map((s) => s.fullName).join(', ')}
              </Typography>
              <Box component="section" aria-label="Workflow snapshot">
                <Typography variant="subtitle2">
                  Workflow snapshot {snapshot ? `(from configuration v${snapshot.configurationVersion}, published ${formatDateTime(snapshot.configurationPublishedAt)})` : ''}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Copied when the project was created; later workflow publications do not change it.
                </Typography>
                {snapshot ? (
                  <TableContainer component={Paper} variant="outlined" sx={{ mt: 1 }}>
                    <Table size="small" aria-label="Snapshot components">
                      <TableHead>
                        <TableRow>
                          <TableCell>Component</TableCell>
                          <TableCell>Definition</TableCell>
                          <TableCell>Enabled</TableCell>
                          <TableCell>Settings</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {snapshot.components.map((c) => (
                          <TableRow key={c.key}>
                            <TableCell>{c.key}</TableCell>
                            <TableCell>v{c.definitionVersion}</TableCell>
                            <TableCell>{c.enabled ? 'Yes' : 'No'}</TableCell>
                            <TableCell>
                              <code>{c.settings ? JSON.stringify(c.settings) : '—'}</code>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                ) : (
                  <Typography>No snapshot recorded.</Typography>
                )}
              </Box>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}

function NewProjectDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [terms, setTerms] = useState<TermRecord[]>([])
  const [students, setStudents] = useState<UserRecord[]>([])
  const [lecturers, setLecturers] = useState<UserRecord[]>([])
  const [termId, setTermId] = useState('')
  const [studentId, setStudentId] = useState('')
  const [supervisors, setSupervisors] = useState<string[]>([])
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let current = true
    void universityApi.terms({ pageSize: 100 }).then((r) => current && r.ok && setTerms(r.data.items.filter((t) => t.status !== 'CLOSED')))
    void universityApi.users({ role: 'STUDENT', status: 'active', pageSize: 100 }).then((r) => current && r.ok && setStudents(r.data.items))
    void universityApi.users({ role: 'LECTURER', status: 'active', pageSize: 100 }).then((r) => current && r.ok && setLecturers(r.data.items))
    return () => {
      current = false
    }
  }, [])

  const toggle = (id: string) =>
    setSupervisors((list) => (list.includes(id) ? list.filter((v) => v !== id) : [...list, id]))

  const submit = async () => {
    if (!termId || !studentId || !title.trim() || supervisors.length === 0) {
      setError('Choose a term, a student and at least one lecturer, and enter a title.')
      return
    }
    setBusy(true)
    setError(null)
    const result = await projectsApi.create({
      termId,
      studentId,
      supervisorIds: supervisors,
      title,
      ...(description.trim() ? { description } : {}),
    })
    setBusy(false)
    if (result.ok) onDone()
    else setError(describeProjectFailure(result))
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New project</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Alert severity="info">
            Direct creation is available only for terms whose published workflow does not enable online topic
            registration. The project copies the currently published workflow.
          </Alert>
          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}
          <TextField select label="Academic term" value={termId} onChange={(e) => setTermId(e.target.value)}>
            {terms.map((t) => (
              <MenuItem key={t.id} value={t.id}>
                {t.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select label="Student" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
            {students.map((s) => (
              <MenuItem key={s.id} value={s.id}>
                {s.fullName} ({s.email})
              </MenuItem>
            ))}
          </TextField>
          <Box component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
            <Typography component="legend" variant="body2" color="text.secondary">
              Supervising lecturer(s)
            </Typography>
            {lecturers.map((l) => (
              <FormControlLabel key={l.id} label={l.fullName} control={<Checkbox checked={supervisors.includes(l.id)} onChange={() => toggle(l.id)} />} />
            ))}
          </Box>
          <TextField label="Project title" value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 255 } }} />
          <TextField label="Description (optional)" multiline minRows={2} value={description} onChange={(e) => setDescription(e.target.value)} slotProps={{ htmlInput: { maxLength: 4000 } }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy}>
          Create project
        </Button>
      </DialogActions>
    </Dialog>
  )
}

/** Projects visible to the signed-in role (admin: university, lecturer: supervised, student: own). */
export function ProjectsPage() {
  const { state } = useAuth()
  const role = state.status === 'anonymous' ? null : state.user.role
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const list = useList(() => projectsApi.list({ page, pageSize: PAGE_SIZE }), [page])
  if (role !== 'STUDENT' && role !== 'LECTURER' && role !== 'UNIVERSITY_ADMIN') return null
  return (
    <Stack spacing={2}>
      <PageHeader
        title={role === 'STUDENT' ? 'My project' : role === 'LECTURER' ? 'Supervised projects' : 'Projects'}
        subtitle="Open a project to see its members and the workflow snapshot it was created with."
        action={
          role === 'UNIVERSITY_ADMIN' ? (
            <Button variant="contained" onClick={() => setCreating(true)}>
              New project
            </Button>
          ) : undefined
        }
      />
      <ListStatus list={list} emptyText="No projects yet." />
      {list.data && list.data.items.length > 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small" aria-label="Projects">
            <TableHead>
              <TableRow>
                <TableCell>Title</TableCell>
                <TableCell>Student</TableCell>
                <TableCell>Supervisor(s)</TableCell>
                <TableCell>Term</TableCell>
                <TableCell>Workflow</TableCell>
                <TableCell>Source</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.data.items.map((p) => (
                <TableRow key={p.id} hover>
                  <TableCell>{p.title}</TableCell>
                  <TableCell>{p.students.map((s) => s.fullName).join(', ')}</TableCell>
                  <TableCell>{p.supervisors.map((s) => s.fullName).join(', ')}</TableCell>
                  <TableCell>{p.term.name}</TableCell>
                  <TableCell>{p.workflowVersion ? `v${p.workflowVersion}` : '—'}</TableCell>
                  <TableCell>{SOURCE_LABEL[p.source]}</TableCell>
                  <TableCell>
                    <Chip size="small" label={p.status} />
                  </TableCell>
                  <TableCell align="right">
                    <Button size="small" onClick={() => setSelected(p.id)}>
                      View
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
        <NewProjectDialog
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false)
            list.reload()
          }}
        />
      )}
      {selected && <ProjectDialog id={selected} onClose={() => setSelected(null)} />}
    </Stack>
  )
}
