# Frontend authentication foundation (S6-A)

Non-visual layer; the login UI, change-password UI and route guards are S6-B.

## Files

- `authTypes.ts`: types and hand-written payload parsers mirrored from `apps/api/src/auth` (roles, `AuthenticatedUser`, `TokenPair`, `LoginResponse`, `PASSWORD_CHANGE_REQUIRED`, sanitized error parsing).
- `authApi.ts`: `createAuthApi()`; `login`, `refresh`, `logout`, `logoutAll`, `me`, `changePassword` and a low-level `send`. Never throws and never logs. Failures are `http` (status, optional `code`, sanitized validation `details`), `network` (including a missing `VITE_API_BASE_URL`, timeout), `invalid-response` or `unauthenticated`. Backend `message` text is never copied.
- `sessionManager.ts`: `createSessionManager(api)` and the application singleton `authSession`.

## Backend contracts (verified from source)

| Endpoint (`/api/v1/auth`) | Auth | Success | Notes |
| --- | --- | --- | --- |
| `POST login` `{email, password}` | public | 200 `{accessToken, refreshToken, tokenType: 'Bearer', expiresIn, user}` | generic 401 on failure |
| `POST refresh` `{refreshToken}` | public | 200 token pair | rotation; reuse gives 401 |
| `POST logout` `{refreshToken}` | public | 204 | idempotent |
| `POST logout-all` | Bearer | 204 | allowed while `mustChangePassword` |
| `GET me` | Bearer | 200 `{id, email, fullName, role, universityId, mustChangePassword}` | allowed while `mustChangePassword` |
| `POST change-password` `{currentPassword, newPassword}` | Bearer | 204 | revokes all sessions; wrong current password gives 403, policy violation 400 with `details` |

Error body: `{statusCode, error, message, path, timestamp, code?, details?}`. `code: PASSWORD_CHANGE_REQUIRED` marks the restricted-account 403.

## Session design

- States: `anonymous`, `authenticated`, `password-change-required` (exposed state contains the user only, never tokens).
- A `generation` counter identifies the session. Sign-out, successful login, refresh failure and password change bump it; any async result from an older generation is discarded (and a discarded login or refresh result is revoked best-effort).
- One refresh flight per generation. Concurrent 401s share it; a request whose token was already replaced retries with the new pair without refreshing again. At most one retry; a second 401 is returned as is.
- Refresh failure of any kind clears the session (fail closed).
- `logout()` clears locally first, waits for an in-flight refresh so its orphaned token is revoked, then reports `serverRevocation`.

## Tests

`npm test` (Vitest, node environment, synthetic data and mocked `fetch`/API only).

## Limitations

- A page reload signs the user out (memory-only tokens). Expiry is handled reactively on 401; there is no proactive timer.
- A transient network error during refresh signs the user out.
- Web-to-API Preview connectivity (Deployment Protection) is unresolved and unverified.

## S6-B prerequisites

Login and change-password forms, route guards, role-aware navigation, a React hook/provider over `authSession`, UI dependencies (MUI, React Router, React Hook Form, Zod) requiring approval, and hosted Web-to-API connectivity.
