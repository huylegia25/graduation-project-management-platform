import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  InputAdornment,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import { useAuth } from './authContext'
import { changePasswordSchema, type ChangePasswordValues } from './authSchemas'
import { describeChangePasswordFailure, type ChangePasswordError } from './authMessages'

/**
 * Used for both the mandatory first-login change and the voluntary change.
 * Success clears the session, so the route guard returns the user to the login
 * page. The mutation is never replayed automatically.
 */
export function ChangePasswordPage() {
  const { state, changePassword, logout } = useAuth()
  const [error, setError] = useState<ChangePasswordError | null>(null)
  const [show, setShow] = useState(false)
  const submitting = useRef(false)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  })

  const mandatory = state.status === 'password-change-required'

  const onSubmit = async (values: ChangePasswordValues) => {
    if (submitting.current) return
    submitting.current = true
    setError(null)
    try {
      const result = await changePassword(values.currentPassword, values.newPassword)
      if (!result.ok) setError(describeChangePasswordFailure(result))
    } finally {
      submitting.current = false
    }
  }

  const toggle = (
    <InputAdornment position="end">
      <IconButton
        aria-label={show ? 'Hide passwords' : 'Show passwords'}
        onClick={() => setShow((value) => !value)}
        edge="end"
      >
        {show ? <VisibilityOff /> : <Visibility />}
      </IconButton>
    </InputAdornment>
  )
  const type = show ? 'text' : 'password'

  return (
    <Box sx={{ display: 'grid', placeItems: 'start center', pt: { xs: 1, sm: 4 } }}>
      <Paper variant="outlined" sx={{ width: '100%', maxWidth: 480, p: { xs: 3, sm: 4 } }}>
        <Stack spacing={2.5} component="form" noValidate onSubmit={(event) => void handleSubmit(onSubmit)(event)}>
          <Box>
            <Typography variant="h2" component="h1">
              Change password
            </Typography>
            <Typography color="text.secondary">
              {mandatory
                ? 'You must set a new password before you can continue.'
                : 'Changing your password signs you out on every device.'}
            </Typography>
          </Box>
          {error && (
            <Alert
              severity="error"
              role="alert"
              action={
                error.sessionLost ? (
                  <Button color="inherit" size="small" onClick={() => void logout()}>
                    Sign in again
                  </Button>
                ) : undefined
              }
            >
              {error.message}
            </Alert>
          )}
          <TextField
            label="Current password"
            type={type}
            autoComplete="current-password"
            fullWidth
            error={Boolean(errors.currentPassword)}
            helperText={errors.currentPassword?.message}
            slotProps={{ input: { endAdornment: toggle } }}
            {...register('currentPassword')}
          />
          <TextField
            label="New password"
            type={type}
            autoComplete="new-password"
            fullWidth
            error={Boolean(errors.newPassword)}
            helperText={errors.newPassword?.message ?? 'Use 15–128 characters. Avoid commonly used passwords.'}
            {...register('newPassword')}
          />
          <TextField
            label="Confirm new password"
            type={type}
            autoComplete="new-password"
            fullWidth
            error={Boolean(errors.confirmPassword)}
            helperText={errors.confirmPassword?.message}
            {...register('confirmPassword')}
          />
          <Button
            type="submit"
            variant="contained"
            size="large"
            disabled={isSubmitting}
            startIcon={isSubmitting ? <CircularProgress size={18} color="inherit" /> : undefined}
          >
            {isSubmitting ? 'Changing password' : 'Change password'}
          </Button>
        </Stack>
      </Paper>
    </Box>
  )
}
