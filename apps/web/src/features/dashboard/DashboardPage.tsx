import { Link as RouterLink } from 'react-router'
import { Box, Button, Paper, Stack, Typography } from '@mui/material'
import { platformApi, universityApi, type Page } from '../admin/adminApi'
import { useList } from '../admin/adminHooks'
import { useAuth } from '../auth/authContext'
import { ROLE_LABEL, ROUTES } from '../auth/roles'
import type { ApiResult, UserRole } from '../auth/authTypes'
import { projectsApi, registrationsApi } from '../projects/projectsApi'
import { NotificationsPanel } from './NotificationsPanel'

interface DashboardCard {
  label: string
  path: string
  load: () => Promise<ApiResult<Page<unknown>>>
}

const countQuery = { pageSize: 1 }
const cards: Record<UserRole, DashboardCard[]> = {
  PLATFORM_ADMIN: [
    { label: 'Universities', path: ROUTES.platformUniversities, load: () => platformApi.universities(countQuery) },
  ],
  UNIVERSITY_ADMIN: [
    { label: 'Lecturers and students', path: ROUTES.universityUsers, load: () => universityApi.users(countQuery) },
    { label: 'Academic terms', path: ROUTES.universityTerms, load: () => universityApi.terms(countQuery) },
    { label: 'Topic registrations', path: ROUTES.universityRegistrations, load: () => registrationsApi.list(countQuery) },
    { label: 'University projects', path: ROUTES.universityProjects, load: () => projectsApi.list(countQuery) },
  ],
  LECTURER: [
    { label: 'Assigned registrations', path: ROUTES.lecturerRegistrations, load: () => registrationsApi.list(countQuery) },
    { label: 'Supervised projects', path: ROUTES.lecturerProjects, load: () => projectsApi.list(countQuery) },
  ],
  STUDENT: [
    { label: 'My registrations', path: ROUTES.studentRegistrations, load: () => registrationsApi.list(countQuery) },
    { label: 'My projects', path: ROUTES.studentProjects, load: () => projectsApi.list(countQuery) },
  ],
}

function SummaryCard({ card, userId }: { card: DashboardCard; userId: string }) {
  const { data, loading, error } = useList(card.load, [userId, card.path])
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography color="text.secondary" sx={{ pl: 1 }}>
        {loading ? 'Loading count…' : error ? 'Count unavailable' : data?.total}
      </Typography>
      <Button component={RouterLink} to={card.path}>{card.label}</Button>
    </Paper>
  )
}

export function DashboardPage() {
  const { state } = useAuth()
  if (state.status === 'anonymous') return null
  const { user } = state
  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h1" component="h1">{ROLE_LABEL[user.role]}</Typography>
        <Typography color="text.secondary">Signed in as {user.fullName}.</Typography>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' }, gap: 2 }}>
        {cards[user.role].map((card) => <SummaryCard key={card.path} card={card} userId={user.id} />)}
      </Box>
      {user.role !== 'PLATFORM_ADMIN' && <NotificationsPanel key={user.id} userId={user.id} />}
    </Stack>
  )
}
