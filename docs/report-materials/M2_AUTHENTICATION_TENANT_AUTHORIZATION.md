# M2: Authentication and tenant authorization

Scope: email/password authentication with rotating refresh tokens, durable server-side sessions, deny-by-default RBAC,
tenant-scope helpers, first Platform Admin bootstrap CLI, and the frontend sign-in layer. Merged as `892fd72` (PR #5,
19 commits). Decisions D-013 to D-020; evidence in [PROJECT_STATUS.md](../PROJECT_STATUS.md#milestone-2-s2-b-authentication-migration-applied-to-supabase-development-executed-by-the-agent).

## 1. Requirements

| ID | Requirement | Source |
|---|---|---|
| AU-01 | Login and logout; no public self-registration; four roles only | AGENTS.md sections 4, 8 |
| AU-02 | Passwords hashed (scrypt), never stored or logged in clear | section 9 |
| AU-03 | Server-side authentication and RBAC on every route; frontend guards are convenience only | sections 4, 11 |
| AU-04 | University scope derived from the authenticated user, never from client input; cross-tenant access denied and tested | section 4 |
| AU-05 | Refresh tokens rotate; reuse ends the session; logout, logout-all, password change and deactivation revoke sessions | section 3 (JWT with refresh) |
| AU-06 | Accounts can be forced to change a temporary password before any other action | D-013, D-016 |
| AU-07 | Brute-force resistance: lockout and bounded hashing cost | D-013, D-015 |
| AU-08 | Accounts and universities are deactivated, not deleted | section 4 |
| AU-09 | Errors and logs leak no tokens, hashes or stack traces | section 9 |

Key design choices: `@nestjs/authentication@1.0.0` (pinned, scrypt `PasswordHasher`, no Supabase Auth), HS256 JWT with explicit
issuer/audience, access 15 min, refresh 24 h, absolute session 7 days, tokens in browser memory only, lockout after 5 failures
in 15 minutes for 15 minutes ([auth-config.ts](../../apps/api/src/config/auth-config.ts), D-013).

## 2. Role and permission matrix

### 2.1 Implemented at M2 (route policy, [authorization.decorators.ts](../../apps/api/src/authorization/authorization.decorators.ts))

Policies are `@PublicRoute()`, `@Authenticated()` or `@Roles(...)`; a route with none (or several) is denied with 403.
No role inheritance and no Platform Admin bypass. No `@Roles(...)` business route existed at M2 (they begin in M3).

| Route | Anonymous | Any active user | `must_change_password` user |
|---|---|---|---|
| `GET /`, `/api/v1/health`, `/api/v1/health/db` | yes | yes | yes |
| `POST /auth/login`, `/refresh`, `/logout` | yes | yes | yes |
| `GET /auth/me`, `POST /auth/change-password`, `POST /auth/logout-all` | 401 | yes | **yes** (only these) |
| Any other protected route | 401 | by policy | 403 `PASSWORD_CHANGE_REQUIRED` |

### 2.2 Role capabilities (design target from AGENTS.md, enforced from M3 onward)

| Capability | PLATFORM_ADMIN | UNIVERSITY_ADMIN | LECTURER | STUDENT |
|---|---|---|---|---|
| `university_id` | NULL | one | one | one |
| Manage universities and University Admins | yes | no | no | no |
| Manage lecturers, students, terms, projects | no | own university | no | no |
| Review registrations and reports | no | no | assigned only | no |
| Submit registrations, reports, documents | no | no | no | own project |
| Tenant data access | none implicit | own university | own university | own university |

Rules already coded in [tenant.ts](../../apps/api/src/authorization/tenant.ts) **[C]**: `tenantOf(principal)` (403 for
PLATFORM_ADMIN or missing university), `scopeToUniversity` (tenant overwrites any client `universityId`), `assertInTenant`
(foreign record returns **404**, not 403).

Frontend role areas: `/platform`, `/university`, `/lecturer`, `/student` ([roles.ts](../../apps/web/src/features/auth/roles.ts));
wrong role goes to `/forbidden`. This is UX only.

## 3. Authentication ERD

Source: migration `20261216120000_create_authentication_tables`, [schema.prisma](../../apps/api/prisma/schema.prisma). Four tables;
all FKs `ON DELETE/UPDATE RESTRICT`.

```mermaid
erDiagram
    universities ||--o{ users : "university_id"
    users ||--o{ auth_session_families : "user_id"
    auth_session_families ||--o{ auth_refresh_tokens : "family_id"
    universities {
        uuid id PK
        varchar code UK "normalized"
        varchar name
        boolean is_active
    }
    users {
        uuid id PK
        uuid university_id FK "NULL only for PLATFORM_ADMIN"
        user_role role
        varchar email UK "lower-case, trimmed"
        varchar password_hash "scrypt"
        boolean is_active
        boolean must_change_password
        int session_version "monotonic"
        int failed_login_attempts
        timestamptz first_failed_login_at
        timestamptz locked_until
    }
    auth_session_families {
        varchar id PK
        uuid user_id FK
        varchar session_id UK "sid claim"
        int session_version "version at login"
        timestamptz expires_at "max 7 days"
        timestamptz revoked_at "write-once"
        varchar revoke_reason "write-once"
    }
    auth_refresh_tokens {
        varchar id PK "SHA-256 digest, never the token"
        varchar family_id FK
        jsonb claims
        timestamptz expires_at
        timestamptz used_at "write-once"
    }
```

Integrity enforced by the database (D-014): CHECK `(role = 'PLATFORM_ADMIN') = (university_id IS NULL)`; normalized unique email;
triggers make `session_version` monotonic and force a bump on password, role, university or deactivation change; university
deactivation bumps all its users; a family is creatable only for an active user and university at the current version; family
revocation and token use are write-once; a token cannot outlive its family. RLS on, no policies, all privileges revoked from
`PUBLIC`, `anon`, `authenticated`, `service_role`. A family is **usable** only if not revoked, not expired, its version equals
the user's, and user and university are active; role and tenant are always read from the database, never from token claims.

## 4. Sequence diagrams

Components: `AuthController` (thin) -> `AuthService` -> `AuthRepository` / `PrismaRefreshTokenStore` ([auth/](../../apps/api/src/auth)).

### 4.1 Login

```mermaid
sequenceDiagram
    actor C as Client (SPA)
    participant API as AuthController / AuthService
    participant PW as PasswordService (scrypt, max 2 concurrent)
    participant DB as PostgreSQL
    C->>API: POST /auth/login {email, password}
    API->>DB: find user by normalized email (no lock)
    API->>PW: verify password (dummy hash if unknown, inactive or locked)
    alt wrong password or unusable account
        API->>DB: atomic failed-login update (5th in 15 min sets locked_until)
        API-->>C: 401 generic
    else password valid
        API->>DB: conditional UPDATE: same session_version, active, not locked, reset counters
        alt conditional update affected 0 rows
            API-->>C: 401 generic
        else
            API->>DB: tx: lock university, user; check version; insert family (sid, sv) and refresh token
            API-->>C: 200 accessToken, refreshToken, expiresIn, user (incl. mustChangePassword)
        end
    end
```

### 4.2 Refresh token rotation

```mermaid
sequenceDiagram
    actor C as Client
    participant API as AuthService / package refresh flow
    participant ST as PrismaRefreshTokenStore
    participant DB as PostgreSQL
    C->>API: POST /auth/refresh {refreshToken}
    API->>ST: saveRefreshToken(successor)
    ST->>DB: insert token (family must already exist, no family creation on refresh)
    API->>ST: markRefreshTokenUsed(old)
    ST->>DB: tx: lock university, user, family; UPDATE used_at WHERE used_at IS NULL AND family usable AND token not expired
    alt exactly one row updated
        API-->>C: 200 new access + refresh token
    else lost race, reuse, expired, revoked or obsolete
        API->>ST: revokeRefreshTokenFamily (reason UNSPECIFIED)
        API-->>C: 401
    end
```

### 4.3 Mandatory password change

```mermaid
sequenceDiagram
    actor C as Client
    participant G as Guards (Authentication, Authorization)
    participant API as AuthService
    participant DB as PostgreSQL
    C->>G: POST /auth/login
    G-->>C: 200 user.mustChangePassword = true
    Note over C: SPA redirects to /change-password
    C->>G: any other protected route
    G-->>C: 403 code PASSWORD_CHANGE_REQUIRED
    C->>G: POST /auth/change-password {currentPassword, newPassword}
    G->>API: allowed (flag exempts me, change-password, logout-all)
    API->>API: policy check (15-128 NFKC, blocklist, not same, no account info)
    API->>DB: tx: lock user FOR UPDATE, family FOR SHARE; revalidate; verify current; new hash
    API->>DB: session_version + 1, must_change_password = false, revoke all families
    API-->>C: 204 (wrong current password 403, policy violation 400, stale session 401)
    Note over C: SPA clears local session and returns to /login
```

### 4.4 Logout and logout-all

```mermaid
sequenceDiagram
    actor C as Client
    participant API as AuthService
    participant DB as PostgreSQL
    C->>C: clear in-memory session first
    C->>API: POST /auth/logout {refreshToken}
    API->>DB: UPDATE family SET revoked_at WHERE revoked_at IS NULL (idempotent)
    API-->>C: 204 (also for unknown token)
    opt sign out of all devices
        C->>API: POST /auth/logout-all (Bearer)
        API->>DB: one tx: session_version + 1 and revoke all open families
        API-->>C: 204 (client clears session only after 204)
    end
```

## 5. Authentication activity diagram (every request)

```mermaid
flowchart TD
    A[Request arrives] --> B{Route public?}
    B -- yes --> Z[Handler runs]
    B -- no --> C{Valid Bearer JWT<br/>HS256, iss, aud, exp?}
    C -- no --> U1[401]
    C -- yes --> D[Load user, university and family by sid<br/>in one DB query]
    D --> E{sub owns family, sv equals family version,<br/>family not revoked or expired,<br/>user and university active?}
    E -- no --> U1
    E -- yes --> F{Exactly one policy declared?}
    F -- no --> F1[403 deny by default]
    F -- yes --> G{must_change_password<br/>and route not exempt?}
    G -- yes --> G1[403 PASSWORD_CHANGE_REQUIRED]
    G -- no --> H{Policy}
    H -- authenticated --> Z
    H -- roles --> I{Principal role in allowlist?}
    I -- no --> F1
    I -- yes --> Z
    Z --> T[Tenant rules in service:<br/>tenantOf, scopeToUniversity, 404 on foreign record]
```

Guard order is fixed: package `AuthenticationGuard`, then [AuthorizationGuard](../../apps/api/src/authorization/authorization.guard.ts),
both registered once in [auth.module.ts](../../apps/api/src/auth/auth.module.ts). Database failures yield 503, never a pass.

## 6. Frontend authentication architecture

```mermaid
flowchart LR
    LP[LoginPage<br/>ChangePasswordPage<br/>RHF + Zod] --> AP[AuthProvider<br/>useSyncExternalStore]
    AP --> SM[authSession singleton<br/>sessionManager.ts<br/>tokens in module closure]
    SM --> API[authApi.ts typed client<br/>fetch, credentials omit, no-store]
    API -->|Bearer header| BE[(NestJS /api/v1/auth)]
    AP --> RG[Route guards<br/>RequireAuth, RequireActiveAccount, RequireRole]
    RG --> SH[AppShell + role pages]
```

| Concern | Design (files under [apps/web/src](../../apps/web/src)) |
|---|---|
| Token storage | Memory only; no localStorage, sessionStorage, cookies or URLs; reload signs out (D-018) |
| Session states | `anonymous`, `authenticated`, `password-change-required`; exposed state holds the user, never tokens |
| Refresh | Reactive on 401, single flight per session generation, one retry for GET or `replayable` requests; any refresh failure clears the session ([sessionManager.ts](../../apps/web/src/features/auth/sessionManager.ts)) |
| Race safety | Generation counter discards results from superseded sessions; logout waits for an in-flight refresh to revoke its token |
| Guards | UX only ([routeGuards.tsx](../../apps/web/src/app/routeGuards.tsx)); password change takes precedence over role routes; return path restricted by `safeReturnPath` |
| Messages | Fixed client strings from status and known rule names; backend `message` never displayed; login 401 stays generic |
| Forms | React Hook Form + Zod mirroring backend limits (advisory) |
| Production switch | `VITE_AUTH_ENABLED=false` renders "Sign in unavailable" (D-020), not a security control |
| Hosting | `apps/web/vercel.json` SPA rewrite for deep links |

UI stack: MUI 9, React Router 8, React Hook Form 7, Zod 4 (owner-approved dependencies, D-019).

## 7. API endpoint summary at M2

All `/api/v1/auth/*` responses carry `Cache-Control: no-store`. Error body: `{statusCode, error, message, path, timestamp, code?, details?}`.

| Method and path | Auth | Success | Notable errors |
|---|---|---|---|
| `GET /` , `GET /health`, `GET /health/db` | public | 200 / 200 / 200 or 503 | `health/db` 503 `disabled` in Production |
| `POST /auth/login` | public | 200 tokens + user | 400, 401 generic (also lockout), 503 |
| `POST /auth/refresh` | public | 200 new token pair | 401 invalid, expired, revoked, reused |
| `POST /auth/logout` | public | 204 idempotent | 400 |
| `POST /auth/logout-all` | Bearer | 204 | 401 |
| `GET /auth/me` | Bearer | 200 identity from DB | 401 |
| `POST /auth/change-password` | Bearer | 204, all sessions revoked | 400 policy `details`, 401 stale, 403 wrong current password or locked |
| `GET /docs`, `/docs-json` | Swagger gate | Development and Preview only | 404 in Production |

Operational tools (not HTTP): `npm run db:bootstrap-admin:dry-run|apply` creates the first PLATFORM_ADMIN (guarded, interactive,
advisory-locked, `must_change_password` true, D-017). Run once by the owner on Development only.

## 8. Recorded test results

| Suite | Result | Tag |
|---|---|---|
| API unit | 163 pass (95 at M1) | [A] |
| API e2e | 23 pass | [A] |
| API database integration (disposable embedded PostgreSQL, 9 files) | 140 pass (27 at M1): official `authenticationStoreContract` against the real store, race tests (parallel refresh, refresh vs logout / logout-all / password change / deactivation, login vs password change, parallel failed logins), schema and trigger tests, authorization, bootstrap | [A] |
| API lint, `nest build`, `prisma validate` | exit 0 | [A] |
| Web (Vitest, jsdom + node) | 122 pass (117 at S7-A regression); ESLint, `tsc -b`, Vite build exit 0 | [A] |
| Web `npm audit` (also `--omit=dev`) | 0 vulnerabilities | [A] |
| Browser run against disposable local API and DB: four role logins, guard redirects, forced password change, logout-all, 375 px layout, no browser storage entries, CORS | pass; one defect found and fixed (missing expiry notice) | [A] |
| Hosted API smoke on Preview (`3b2377d`): public routes, Swagger, 401s, generic failure, CORS | 12/12 | [O] |
| Hosted authentication flow on Preview (login, me, forced change, old tokens dead, relogin, refresh rotation, logout, post-logout invalidation) | 11/11 | [O] |
| Production smoke under Option A (health, `health/db` disabled, Swagger 404, login 503 sanitized, `me` 401, CORS, SPA routes) | pass | [O] |

Counts are from the last full runs before merge (source unchanged afterwards); they were not rerun while compiling this
material. WARN/ERROR lines in test output come from deliberate negative-path tests.

Notable findings to present: Prisma pg adapter misreads `timestamptz` unless the session time zone is UTC (fixed by binding ISO
UTC text in raw SQL; test database set to UTC+14 to keep the regression visible); Windows PowerShell bootstrap prompt bug
(fixed `2b5579a`, regression test, owner-verified); 375 px AppBar overlap (fixed in `AppShell.tsx`, measured at 280/375/768/1280).

## 9. Known limitations

| Limitation | Reference |
|---|---|
| Production has no database; real sign-in works only on Local, Development and Preview. Production login returns sanitized 503 and the UI shows "unavailable" | D-020, OQ-003, OQ-024 |
| Hosted Web-to-API authentication on Preview is **not verified**: Vercel Deployment Protection (inferred, not confirmed) intercepts cross-origin calls | OQ-005 |
| Reload signs the user out (memory-only tokens); no proactive refresh timer | D-013, D-018 |
| Hosted scrypt latency and Supavisor timing unmeasured; per-instance cap of 2 concurrent hashes, no global limit | S7-B |
| No WAF rate limiting; lockout does not stop password spraying and allows targeted lock-out | OQ-022 |
| Refresh-token and family purge job not implemented (retention policy approved: expiry + 30 days) | OQ-023 |
| `npm audit` 3 high under `--omit=dev` via `prisma -> @prisma/config -> effect`; no runtime import found, deployed bundle unchecked | OQ-014 |
| Password blocklist is small and project-written, not breach-corpus based | D-015 |
| Tenant isolation rests on service-level scoping (backend role bypasses RLS); every later endpoint needs its own cross-tenant test | D-014, D-016 |
| Cosmetic: 503 body label `Internal Server Error` | OQ-024 |
| Embedded-PostgreSQL tests verified on Windows with Node 24 only | D-012 |
