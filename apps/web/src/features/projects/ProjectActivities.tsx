import { useCallback, useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, CircularProgress, Divider, Paper, Stack, TextField, Typography } from '@mui/material'
import { formatDateTime } from '../admin/adminHooks'
import { describeProjectFailure } from './projectsApi'
import {
  activitiesApi,
  type DocumentsRecord,
  type PeriodRecord,
  type ProgressRecord,
  type ReviewInfo,
  type SubmissionStatus,
} from './activitiesApi'

const STATUS_COLOR: Record<string, 'default' | 'success' | 'warning' | 'info' | 'error'> = {
  OPEN: 'info',
  OVERDUE: 'warning',
  MISSED: 'error',
  SUBMITTED: 'info',
  REVISION_REQUESTED: 'warning',
  APPROVED: 'success',
}

function StatusChip({ status }: { status: SubmissionStatus | string }) {
  return <Chip size="small" label={status.replace('_', ' ')} color={STATUS_COLOR[status] ?? 'default'} />
}

function ReviewBlock({ review }: { review: ReviewInfo | null }) {
  if (!review) return null
  return (
    <Typography variant="body2" color="text.secondary">
      {review.decision === 'APPROVED' ? 'Approved' : 'Revision requested'} by {review.reviewer.fullName} on{' '}
      {formatDateTime(review.createdAt)}
      {review.feedback ? `: ${review.feedback}` : ''}
    </Typography>
  )
}

/** Approve / request-revision controls shared by reports and documents. */
function ReviewForm({
  label,
  onReview,
}: {
  label: string
  onReview: (body: { decision: 'APPROVE' | 'REQUEST_REVISION'; feedback?: string }) => Promise<string | null>
}) {
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (decision: 'APPROVE' | 'REQUEST_REVISION') => {
    if (decision === 'REQUEST_REVISION' && !feedback.trim()) {
      setError('Feedback is required when requesting a revision.')
      return
    }
    setBusy(true)
    setError(null)
    const failure = await onReview({ decision, feedback: feedback.trim() || undefined })
    setBusy(false)
    if (failure) setError(failure)
    else setFeedback('')
  }
  return (
    <Stack spacing={1} sx={{ mt: 1 }}>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField
        label={`Feedback (${label})`}
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
        multiline
        minRows={2}
        slotProps={{ htmlInput: { maxLength: 4000 } }}
      />
      <Stack direction="row" spacing={1}>
        <Button variant="contained" disabled={busy} onClick={() => void run('APPROVE')}>
          Approve
        </Button>
        <Button variant="outlined" color="warning" disabled={busy} onClick={() => void run('REQUEST_REVISION')}>
          Request revision
        </Button>
      </Stack>
    </Stack>
  )
}

function Period({
  projectId,
  period,
  onChanged,
}: {
  projectId: string
  period: PeriodRecord
  onChanged: () => void
}) {
  const [content, setContent] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!content.trim()) {
      setError('Write the report content first.')
      return
    }
    setBusy(true)
    setError(null)
    const result = await activitiesApi.submitReport(projectId, period.number, content.trim())
    setBusy(false)
    if (result.ok) {
      setContent('')
      onChanged()
    } else setError(describeProjectFailure(result))
  }
  return (
    <Paper variant="outlined" sx={{ p: 2 }} aria-label={`Period ${period.number}`}>
      <Stack spacing={1}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="subtitle2">
            Period {period.number}: {period.start} to {period.end}
          </Typography>
          <StatusChip status={period.state} />
          <Typography variant="body2" color="text.secondary">
            Due {formatDateTime(period.dueAt)}
          </Typography>
        </Stack>
        {period.report?.versions.map((v) => (
          <Box key={v.versionNumber}>
            <Typography variant="body2" color="text.secondary">
              Version {v.versionNumber} by {v.submittedBy.fullName} on {formatDateTime(v.submittedAt)}
              {v.isLate ? ' (late)' : ''}
            </Typography>
            <Typography sx={{ whiteSpace: 'pre-wrap' }}>{v.content}</Typography>
            <ReviewBlock review={v.review} />
          </Box>
        ))}
        {period.canSubmit && (
          <Stack spacing={1}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              label={period.report ? 'Revised report' : 'Report content'}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              multiline
              minRows={3}
              slotProps={{ htmlInput: { maxLength: 10000 } }}
            />
            <Box>
              <Button variant="contained" disabled={busy} onClick={() => void submit()}>
                {period.report ? 'Resubmit report' : 'Submit report'}
              </Button>
            </Box>
          </Stack>
        )}
        {period.canReview && period.report && (
          <ReviewForm
            label="report"
            onReview={async (body) => {
              const result = await activitiesApi.reviewReport(projectId, period.report!.id, body)
              if (result.ok) {
                onChanged()
                return null
              }
              return describeProjectFailure(result)
            }}
          />
        )}
      </Stack>
    </Paper>
  )
}

function ProgressPanel({ projectId }: { projectId: string }) {
  const [data, setData] = useState<ProgressRecord | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let current = true
    void activitiesApi.progress(projectId).then((result) => {
      if (!current) return
      if (result.ok) setData(result.data)
      else setError(describeProjectFailure(result))
    })
    return () => {
      current = false
    }
  }, [projectId, tick])
  const reload = useCallback(() => setTick((v) => v + 1), [])
  return (
    <Box component="section" aria-label="Progress reports">
      <Typography variant="h3" component="h3" sx={{ fontSize: '1.1rem' }}>
        Progress reports
      </Typography>
      {data && (
        <Typography variant="body2" color="text.secondary">
          {data.rules.frequency === 'WEEKLY' ? 'Weekly' : 'Biweekly'} reports, due on ISO weekday {data.rules.dueDayOfWeek};
          late submissions {data.rules.allowLateSubmission ? 'are allowed' : 'are not allowed'}.
        </Typography>
      )}
      <Stack spacing={1} sx={{ mt: 1 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {!data && !error && <CircularProgress aria-label="Loading" />}
        {data?.periods.length === 0 && <Typography>No reporting period has started yet.</Typography>}
        {data?.periods.map((p) => (
          <Period key={p.number} projectId={projectId} period={p} onChanged={reload} />
        ))}
      </Stack>
    </Box>
  )
}

function DocumentsPanel({ projectId }: { projectId: string }) {
  const [data, setData] = useState<DocumentsRecord | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let current = true
    void activitiesApi.documents(projectId).then((result) => {
      if (!current) return
      if (result.ok) setData(result.data)
      else setError(describeProjectFailure(result))
    })
    return () => {
      current = false
    }
  }, [projectId, tick])
  const reload = () => setTick((v) => v + 1)
  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setActionError(null)
    const result = await activitiesApi.upload(projectId, file)
    setBusy(false)
    if (result.ok) reload()
    else setActionError(describeProjectFailure(result))
  }
  const download = async (id: string, name: string) => {
    setActionError(null)
    const result = await activitiesApi.download(projectId, id)
    if (!result.ok) {
      setActionError(describeProjectFailure(result))
      return
    }
    const url = URL.createObjectURL(result.data)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    URL.revokeObjectURL(url)
  }
  return (
    <Box component="section" aria-label="Final documents">
      <Typography variant="h3" component="h3" sx={{ fontSize: '1.1rem' }}>
        Final documents
      </Typography>
      {data && (
        <Typography variant="body2" color="text.secondary">
          Allowed types: {data.rules.allowedFileTypes.join(', ')}; maximum size {data.rules.maxFileSizeMiB} MiB
          {data.rules.maxFileSizeMiB < data.rules.snapshotMaxFileSizeMiB
            ? ` (this deployment temporarily limits uploads to ${data.rules.maxFileSizeMiB} MiB; the project allows ${data.rules.snapshotMaxFileSizeMiB} MiB)`
            : ''}
          .
        </Typography>
      )}
      <Stack spacing={1} sx={{ mt: 1 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {actionError && <Alert severity="error">{actionError}</Alert>}
        {!data && !error && <CircularProgress aria-label="Loading" />}
        {data?.documents.length === 0 && <Typography>No document has been uploaded yet.</Typography>}
        {data?.documents.map((d) => (
          <Paper key={d.id} variant="outlined" sx={{ p: 2 }} aria-label={`Document version ${d.versionNumber}`}>
            <Stack spacing={1}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Typography variant="subtitle2">
                  Version {d.versionNumber}: {d.originalFilename}
                </Typography>
                <StatusChip status={d.status} />
                <Typography variant="body2" color="text.secondary">
                  {(d.sizeBytes / 1024).toFixed(1)} KiB, uploaded by {d.uploadedBy.fullName} on {formatDateTime(d.createdAt)}
                </Typography>
              </Stack>
              <ReviewBlock review={d.review} />
              <Box>
                <Button size="small" onClick={() => void download(d.id, d.originalFilename)}>
                  Download
                </Button>
              </Box>
              {d.canReview && (
                <ReviewForm
                  label="document"
                  onReview={async (body) => {
                    const result = await activitiesApi.reviewDocument(projectId, d.id, body)
                    if (result.ok) {
                      reload()
                      return null
                    }
                    return describeProjectFailure(result)
                  }}
                />
              )}
            </Stack>
          </Paper>
        ))}
        {data?.canUpload && (
          <Box>
            <Button variant="contained" component="label" disabled={busy}>
              {data.documents.length > 0 ? 'Upload new version' : 'Upload document'}
              <input
                hidden
                type="file"
                accept=".pdf,.doc,.docx"
                aria-label="Document file"
                onChange={(e) => {
                  void upload(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </Button>
          </Box>
        )}
      </Stack>
    </Box>
  )
}

/** Activities enabled by the project's immutable workflow snapshot. */
export function ProjectActivities({
  projectId,
  enabledKeys,
}: {
  projectId: string
  enabledKeys: string[]
}) {
  const progress = enabledKeys.includes('PROGRESS_REPORTING')
  const documents = enabledKeys.includes('FINAL_DOCUMENT_SUBMISSION')
  if (!progress && !documents) return null
  return (
    <Stack spacing={2} divider={<Divider flexItem />}>
      {progress && <ProgressPanel projectId={projectId} />}
      {documents && <DocumentsPanel projectId={projectId} />}
    </Stack>
  )
}
