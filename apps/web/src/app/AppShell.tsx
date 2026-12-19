import { useState } from 'react'
import { Link as RouterLink, Outlet, useLocation } from 'react-router'
import {
  Alert,
  AppBar,
  Box,
  Button,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  Menu,
  MenuItem,
  Snackbar,
  Toolbar,
  Typography,
} from '@mui/material'
import MenuIcon from '@mui/icons-material/Menu'
import AccountCircle from '@mui/icons-material/AccountCircle'
import { useAuth } from '../features/auth/authContext'
import { describeLogoutAllFailure } from '../features/auth/authMessages'
import { ROLE_HOME, ROLE_LABEL, ROUTES } from '../features/auth/roles'

const DRAWER_WIDTH = 232

export function AppShell() {
  const { state, logout, logoutAll } = useAuth()
  const location = useLocation()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  if (state.status === 'anonymous') return null
  const { user } = state
  const restricted = state.status === 'password-change-required'

  const nav = restricted
    ? []
    : [
        { label: 'Home', to: ROLE_HOME[user.role] },
        ...(user.role === 'PLATFORM_ADMIN'
          ? [{ label: 'Universities', to: ROUTES.platformUniversities }]
          : []),
        ...(user.role === 'UNIVERSITY_ADMIN'
          ? [
              { label: 'Lecturers & students', to: ROUTES.universityUsers },
              { label: 'Academic terms', to: ROUTES.universityTerms },
              { label: 'Registrations', to: ROUTES.universityRegistrations },
              { label: 'Projects', to: ROUTES.universityProjects },
            ]
          : []),
        ...(user.role === 'LECTURER'
          ? [
              { label: 'Registrations', to: ROUTES.lecturerRegistrations },
              { label: 'Supervised projects', to: ROUTES.lecturerProjects },
            ]
          : []),
        ...(user.role === 'STUDENT'
          ? [
              { label: 'Topic registrations', to: ROUTES.studentRegistrations },
              { label: 'My project', to: ROUTES.studentProjects },
            ]
          : []),
        { label: 'Platform status', to: ROUTES.status },
        { label: 'Change password', to: ROUTES.changePassword },
      ]

  const closeMenu = () => setAnchor(null)
  const signOut = async () => {
    closeMenu()
    await logout()
  }
  const signOutAll = async () => {
    closeMenu()
    if (busy) return
    setBusy(true)
    try {
      const result = await logoutAll()
      if (!result.ok) setFailure(describeLogoutAllFailure(result))
    } finally {
      setBusy(false)
    }
  }

  const navList = (
    <List component="nav" aria-label="Main navigation">
      {nav.map((item) => (
        <ListItemButton
          key={item.to}
          component={RouterLink}
          to={item.to}
          selected={location.pathname === item.to}
          onClick={() => setDrawerOpen(false)}
        >
          <ListItemText primary={item.label} />
        </ListItemButton>
      ))}
    </List>
  )

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh' }}>
      <AppBar position="fixed" sx={{ zIndex: (theme) => theme.zIndex.drawer + 1 }}>
        <Toolbar>
          {!restricted && (
            <IconButton
              color="inherit"
              edge="start"
              aria-label="Open navigation"
              onClick={() => setDrawerOpen(true)}
              sx={{ mr: 1, display: { md: 'none' } }}
            >
              <MenuIcon />
            </IconButton>
          )}
          <Typography
            variant="h6"
            component="div"
            sx={{ flexGrow: 1, minWidth: 0 }}
            noWrap
            title="Graduation Project Platform"
          >
            <Box component="span" sx={{ display: { xs: 'inline', sm: 'none' } }}>
              GPMP
            </Box>
            <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
              Graduation Project Platform
            </Box>
          </Typography>
          {restricted ? (
            <Button color="inherit" onClick={() => void signOut()} sx={{ flexShrink: 0 }}>
              Sign out
            </Button>
          ) : (
            <Button
              color="inherit"
              aria-label={`Account menu, ${user.fullName}`}
              aria-haspopup="menu"
              onClick={(event) => setAnchor(event.currentTarget)}
              sx={{
                minWidth: 0,
                minHeight: 44,
                maxWidth: { xs: 48, sm: 280 },
                flexShrink: 0,
                px: { xs: 1, sm: 1.5 },
              }}
            >
              <AccountCircle />
              <Box
                component="span"
                sx={{
                  display: { xs: 'none', sm: 'block' },
                  ml: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {user.fullName}
              </Box>
            </Button>
          )}
        </Toolbar>
      </AppBar>

      {!restricted && (
        <>
          <Drawer
            variant="temporary"
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            ModalProps={{ keepMounted: false }}
            sx={{ display: { xs: 'block', md: 'none' }, '& .MuiDrawer-paper': { width: DRAWER_WIDTH } }}
          >
            <Toolbar />
            {navList}
          </Drawer>
          <Drawer
            variant="permanent"
            open
            sx={{
              display: { xs: 'none', md: 'block' },
              width: DRAWER_WIDTH,
              flexShrink: 0,
              '& .MuiDrawer-paper': { width: DRAWER_WIDTH, boxSizing: 'border-box' },
            }}
          >
            <Toolbar />
            {navList}
          </Drawer>
        </>
      )}

      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={closeMenu}>
        <Box sx={{ px: 2, py: 1 }}>
          <Typography sx={{ fontWeight: 600 }}>{user.fullName}</Typography>
          <Typography variant="body2" color="text.secondary">
            {ROLE_LABEL[user.role]}
          </Typography>
        </Box>
        <Divider />
        <MenuItem component={RouterLink} to={ROUTES.changePassword} onClick={closeMenu}>
          Change password
        </MenuItem>
        <MenuItem onClick={() => void signOut()}>Sign out</MenuItem>
        <MenuItem onClick={() => void signOutAll()}>Sign out of all devices</MenuItem>
      </Menu>

      <Box component="main" sx={{ flexGrow: 1, p: { xs: 2, sm: 3 }, minWidth: 0 }}>
        <Toolbar />
        <Outlet />
      </Box>

      <Snackbar open={failure !== null} onClose={() => setFailure(null)} autoHideDuration={8000}>
        <Alert severity="error" onClose={() => setFailure(null)}>
          {failure}
        </Alert>
      </Snackbar>
    </Box>
  )
}
