import { useState } from 'react'
import { Alert, Button, Chip, Divider, Paper, Stack, TablePagination, Typography } from '@mui/material'
import { formatDateTime, useList } from '../admin/adminHooks'
import { describeFailure } from '../admin/adminSchemas'
import { notificationsApi } from './notificationsApi'

export function NotificationsPanel({ userId }: { userId: string }) {
  const [page, setPage] = useState(0)
  const [saving, setSaving] = useState(false)
  const [markError, setMarkError] = useState<string | null>(null)
  const { data, loading, error, reload } = useList(
    () => notificationsApi.list(page + 1),
    [userId, page],
  )

  async function markRead(id: string) {
    setSaving(true)
    setMarkError(null)
    try {
      const result = await notificationsApi.markRead(id)
      if (result.ok) reload()
      else setMarkError(describeFailure(result))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 3 }}>
      <Stack spacing={2}>
        <Typography component="h2" variant="h6">Notifications</Typography>
        {loading && <Typography role="status">Loading notifications…</Typography>}
        {error && <Alert severity="error" action={<Button onClick={reload}>Retry</Button>}>{error}</Alert>}
        {markError && <Alert severity="error">{markError}</Alert>}
        {!loading && data?.total === 0 && <Typography color="text.secondary">No notifications yet.</Typography>}
        {!loading && data?.items.length ? (
          <Stack spacing={2} divider={<Divider />}>
            {data.items.map((item) => (
              <Stack key={item.id} direction={{ xs: 'column', sm: 'row' }} spacing={1}
                sx={{ alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between' }}>
                <Stack spacing={0.5} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography sx={{ fontWeight: 600 }}>{item.subject}</Typography>
                  <Typography>{item.message}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {formatDateTime(item.createdAt)}
                  </Typography>
                </Stack>
                {!item.readAt && (
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexShrink: 0 }}>
                    <Chip label="Unread" size="small" color="primary" variant="outlined" />
                    <Button disabled={saving} onClick={() => void markRead(item.id)}
                      aria-label={`Mark notification for ${item.subject} as read`}>Mark as read</Button>
                  </Stack>
                )}
              </Stack>
            ))}
          </Stack>
        ) : null}
        {data && data.total > data.pageSize && (
          <TablePagination component="div" count={data.total} page={page}
            rowsPerPage={data.pageSize} rowsPerPageOptions={[data.pageSize]}
            onPageChange={(_, next) => setPage(next)} />
        )}
      </Stack>
    </Paper>
  )
}
