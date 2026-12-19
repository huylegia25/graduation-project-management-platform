import { useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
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
import { isAuthEnabled } from './authAvailability'
import { useAuth } from './authContext'
import { loginSchema, type LoginValues } from './authSchemas'
import { describeLoginFailure, describeNotice } from './authMessages'
import { ROLE_HOME, ROUTES, safeReturnPath } from './roles'

interface LoginLocationState {
  from?: string
}

export function LoginPage() {
  const { state, login, notice: endNotice } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const routeState = (location.state ?? {}) as LoginLocationState
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submitting = useRef(false)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  })

  if (state.status === 'password-change-required') {
    return <Navigate to={ROUTES.changePassword} replace />
  }
  if (state.status === 'authenticated') {
    const target = safeReturnPath(routeState.from, state.user.role) ?? ROLE_HOME[state.user.role]
    return <Navigate to={target} replace />
  }

  const onSubmit = async (values: LoginValues) => {
    if (submitting.current) return
    submitting.current = true
    setError(null)
    try {
      const result = await login(values.email.trim(), values.password)
      if (!result.ok) {
        setError(describeLoginFailure(result))
        return
      }
      const user = result.data
      void navigate(
        user.mustChangePassword
          ? ROUTES.changePassword
          : (safeReturnPath(routeState.from, user.role) ?? ROLE_HOME[user.role]),
        { replace: true },
      )
    } finally {
      submitting.current = false
    }
  }

  const notice = endNotice ? describeNotice(endNotice) : null

  if (!isAuthEnabled()) {
    return (
      <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2 }}>
        <Paper
          component="main"
          variant="outlined"
          sx={{ width: '100%', maxWidth: 420, p: { xs: 3, sm: 4 } }}
        >
          <Stack spacing={2.5}>
            <Box>
              <Typography variant="h1" component="h1">
                Sign in unavailable
              </Typography>
              <Typography color="text.secondary">
                Graduation Project Management Platform
              </Typography>
            </Box>
            <Alert severity="info">
              Sign-in is not available in this environment yet. Please check back later.
            </Alert>
          </Stack>
        </Paper>
      </Box>
    )
  }

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Paper
        component="main"
        variant="outlined"
        sx={{ width: '100%', maxWidth: 420, p: { xs: 3, sm: 4 } }}
      >
        <Stack spacing={2.5} component="form" noValidate onSubmit={(event) => void handleSubmit(onSubmit)(event)}>
          <Box>
            <Typography variant="h1" component="h1">
              Sign in
            </Typography>
            <Typography color="text.secondary">
              Graduation Project Management Platform
            </Typography>
          </Box>
          {notice && <Alert severity={notice.severity}>{notice.message}</Alert>}
          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}
          <TextField
            label="Email"
            type="email"
            autoComplete="username"
            autoFocus
            fullWidth
            error={Boolean(errors.email)}
            helperText={errors.email?.message}
            {...register('email')}
          />
          <TextField
            label="Password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            fullWidth
            error={Boolean(errors.password)}
            helperText={errors.password?.message}
            slotProps={{
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((value) => !value)}
                      edge="end"
                    >
                      {showPassword ? <VisibilityOff /> : <Visibility />}
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
            {...register('password')}
          />
          <Button
            type="submit"
            variant="contained"
            size="large"
            disabled={isSubmitting}
            startIcon={isSubmitting ? <CircularProgress size={18} color="inherit" /> : undefined}
          >
            {isSubmitting ? 'Signing in' : 'Sign in'}
          </Button>
        </Stack>
      </Paper>
    </Box>
  )
}
