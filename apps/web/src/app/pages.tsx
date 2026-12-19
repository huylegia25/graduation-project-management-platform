import { Link as RouterLink } from 'react-router'
import { Box, Button, Paper, Stack, Typography } from '@mui/material'
import { useAuth } from '../features/auth/authContext'
import { ROLE_LABEL } from '../features/auth/roles'
import { useHomePath } from './useHomePath'

export function RoleLandingPage() {
  const { state } = useAuth()
  if (state.status === 'anonymous') return null
  const { user } = state
  return (
    <Stack spacing={2}>
      <Typography variant="h1" component="h1">
        {ROLE_LABEL[user.role]}
      </Typography>
      <Paper variant="outlined" sx={{ p: 3 }}>
        <Typography>
          Signed in as <strong>{user.fullName}</strong> ({user.email}).
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>
          {user.role === 'PLATFORM_ADMIN' || user.role === 'UNIVERSITY_ADMIN'
            ? 'Use the navigation menu to open the management pages for your role.'
            : 'Management features for this role will be added in later milestones.'}
        </Typography>
      </Paper>
    </Stack>
  )
}

export function ForbiddenPage() {
  const home = useHomePath()
  return (
    <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
      <Typography variant="h1" component="h1">
        Access denied
      </Typography>
      <Typography color="text.secondary">
        Your account does not have access to this area.
      </Typography>
      <Button component={RouterLink} to={home} variant="contained">
        Go to my home page
      </Button>
    </Stack>
  )
}

export function NotFoundPage() {
  const home = useHomePath()
  return (
    <Box sx={{ minHeight: '60vh', display: 'grid', placeItems: 'center' }}>
      <Stack spacing={2} sx={{ alignItems: 'center' }}>
        <Typography variant="h1" component="h1">
          Page not found
        </Typography>
        <Button component={RouterLink} to={home} variant="contained">
          Go to home page
        </Button>
      </Stack>
    </Box>
  )
}
