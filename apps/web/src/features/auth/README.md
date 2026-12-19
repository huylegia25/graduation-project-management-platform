# Frontend authentication foundation (S6-A)

Non-visual layer; the UI layer is described at the end (S6-B).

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
- One refresh flight per generation. Concurrent 401s share it; a request whose token was already replaced retries with the new pair without refreshing again. At most one retry; a second 401 is returned as is. Only GET (or a request explicitly marked `replayable`) is sent again; any other request still triggers the refresh but its 401 is returned to the caller.
- Success statuses are exact (200 with a validated payload, or 204); user payloads must satisfy the role/university invariant; only the known error code and sanitized validation identifiers are kept.
- Refresh failure of any kind clears the session (fail closed).
- `logout()` clears locally first, waits for an in-flight refresh so its orphaned token is revoked, then reports `serverRevocation` (`acknowledged` means a 204 only; `unconfirmed` also covers an interrupted refresh whose new token may be live).
- Server-side revocation (`logout-all`, change-password) is not transactionally linked to a concurrent login; local generation checks only guarantee the local session, and a revoked token self-heals through the next 401 and failed refresh.

## Tests

`npm test` (Vitest, node environment, synthetic data and mocked `fetch`/API only).

## Limitations

- A page reload signs the user out (memory-only tokens). Expiry is handled reactively on 401; there is no proactive timer.
- A transient network error during refresh signs the user out.
- Web-to-API Preview connectivity (Deployment Protection) is unresolved and unverified.

## S6-B: UI layer (see D-019)

- `AuthProvider.tsx`, `authContext.ts` (`useAuth`, no tokens), `LoginPage.tsx`, `ChangePasswordPage.tsx`, `authSchemas.ts`, `authMessages.ts`, `roles.ts` (routes, role homes, `safeReturnPath`).
- `src/app/`: `AppRoutes.tsx`, `routeGuards.tsx`, `AppShell.tsx`, `pages.tsx`, `theme.ts`; UI tests in `AppRoutes.spec.tsx` (jsdom, fake API with the real session manager).
- Routes: `/login`, `/change-password`, `/platform`, `/university`, `/lecturer`, `/student`, `/forbidden`, `/status`, not-found.
- Local run with synthetic data: `npm test` uses mocked APIs. For a browser run, `npm run dev` needs a disposable local API with a disposable database; never use hosted or real credentials.

## S6-C (local browser integration)

Run the web app against the disposable local API/database described in `docs/PROJECT_STATUS.md` (S6-C): `cd apps\api; npm run build; npm run local:integration`, then `cd apps\web; $env:VITE_API_BASE_URL='http://127.0.0.1:3100'; npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`. `apps/web/vercel.json` provides the SPA rewrite. A route-level `React.lazy` experiment saved only about 5% and was not adopted. Hosted Web-to-API Preview connectivity (Deployment Protection) remains unresolved; see the diagnostic checklist in `docs/PROJECT_STATUS.md`.
