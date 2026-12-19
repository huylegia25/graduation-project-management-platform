import { Link as RouterLink } from 'react-router'
import { Box, Button, Stack, Typography } from '@mui/material'
import { useHomePath } from './useHomePath'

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
