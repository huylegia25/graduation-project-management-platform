# Dependency Audit (apps/api)

Assessed: 2026-12-14, after Milestone 1 stage S2 (branch `feat/milestone-1-backend-foundation`, commit `9928b56`).
`npm audit` queries the npm registry; the results change over time, so re-run it before relying on this page.

**Status: no dependency was changed.** `npm audit fix`, forced upgrades, overrides, and Prisma downgrades were not
run and need explicit owner approval.

## Verdict

- No confirmed vulnerability blocks S2 completion or the start of S3.
- The three vulnerabilities reported for production dependencies (`prisma`, `@prisma/config`, `effect`) are one
  chain, reachable only through the Prisma CLI loading `prisma.config.ts`. They are not loaded by the deployed API at
  runtime (evidence below). Residual uncertainty about Vercel packaging is listed under "Remaining uncertainties".
- The other seven findings are dev-only tooling (`@nestjs/cli`, `@nestjs/mau`) and are not used by the application.

## Findings

`npm audit` (all): 10 vulnerable packages (4 low, 1 moderate, 5 high). `npm audit --omit=dev`: 3 (all high).

### Reported for production dependencies (`npm audit --omit=dev`)

| Package | Path | Advisory | Range | Fix |
| --- | --- | --- | --- | --- |
| `effect` | `prisma@7.10.1` -> `@prisma/config@7.10.1` -> `effect@3.20.0` | GHSA-7589-6fvf-x4pw (ReDoS in `Schema.TemplateLiteral` compiled regex, high) | `<=3.22.0` | `effect >= 3.22.1` (3.x latest is 3.22.6) |
| `@prisma/config` | same chain | via `effect` | `>=6.13.0-dev.1` | none of its own; it pins `effect` to exactly `3.20.0` |
| `prisma` | direct, listed in `devDependencies` | via `@prisma/config` | `>=6.13.0-dev.1` | none |

Why `prisma` appears under `--omit=dev`: `@prisma/client` declares `prisma` as an optional peer dependency, so npm
keeps it in the production graph even though our `package.json` lists it under `devDependencies`.

`npm audit` suggests `prisma@6.12.0` as the fix. That is a major downgrade that would drop the approved Prisma 7
architecture, so it is **not** an acceptable fix.

### Dev-only (not in `--omit=dev`)

| Package | Path | Advisories | Notes |
| --- | --- | --- | --- |
| `@nestjs/mau@0.2.9` (direct) | -> `inquirer` -> `external-editor` -> `tmp` | GHSA-52f5-9888-hmc6 (low), GHSA-ph9p-34f9-6g65 (high) | |
| `@nestjs/mau@0.2.9` | -> `undici@6.20.1` | about 21 advisories (npm IDs 1101609 to 1244534), including GHSA-2m5v-pch6-74hx | affects `undici <=6.29.0` |
| `@nestjs/cli` (direct) | -> `minimatch` | GHSA-3924-r96c-gp9w (low) | fix reported available without a major change |

`@nestjs/mau` is a scaffold-generated deploy helper for the Mau platform. Nothing in `apps/api` source, scripts, or
CI uses it (only the scaffold README mentions it). npm's suggested fix (`@nestjs/mau@0.0.6`) is a semver-major
downgrade.

## Reachability analysis

Absence of a direct import does not prove absence of exposure, so three independent checks were used.

1. **Dependency graph** (`npm ls`): `effect` is required only by `@prisma/config`, and `@prisma/config` only by
   `prisma`. `@prisma/client` depends at runtime only on `@prisma/client-runtime-utils` (plus the optional `prisma`
   peer). `@prisma/adapter-pg` and `@prisma/driver-adapter-utils` do not depend on either package.
2. **Static search (corrected).** The earlier search used `Select-String -SimpleMatch` with a pattern containing the
   regex alternation operator `|`. `-SimpleMatch` treats the pattern as a literal string, so such a search could not
   match anything and its result was **invalid**. The search was repeated as a real regular expression covering
   `from 'x'`, `require('x')`, and `import('x')` for `effect`, `@prisma/config`, and `prisma`, over `src`, `test`,
   `dist` (including the generated client), `@prisma/client`, `@prisma/adapter-pg`,
   `@prisma/client-runtime-utils`, and `@prisma/driver-adapter-utils`: **0 matches**. A positive control against
   `node_modules/@prisma/config` (which does `require('effect')`) did match, so the pattern works.
3. **Runtime module-load trace.** The built app (`node dist/main.js`, against Supabase Development) was started with
   a synchronous `module.registerHooks` resolver that logged every `node_modules` package resolved (ESM and
   CommonJS), after requests to `/api/v1/health` and `/api/v1/health/db` (both 200). 98 packages were loaded, e.g.
   `@nestjs/*`, `@prisma/client`, `@prisma/adapter-pg`, `@prisma/client-runtime-utils`, `@prisma/driver-adapter-utils`,
   `@prisma/debug`, `pg`, `express`. **`effect`, `@prisma/config`, and `prisma` were not loaded.**

### Where the vulnerable code does execute

Only in the Prisma CLI (`prisma generate`, `validate`, `migrate status`, `migrate deploy`), which loads
`prisma.config.ts` through `@prisma/config`. This happens on developer machines and in the Vercel build step
(`prisma generate && nest build`). The inputs are our own committed config and schema; no request, user, or tenant
data reaches it. A ReDoS needs an attacker-controlled input to the vulnerable `Schema.TemplateLiteral` regex, which
we do not provide. Practical risk: low (build-time denial of service at worst).

## Remaining uncertainties

- **Vercel function packaging was not inspected.** The runtime trace shows the code path does not load these
  packages, but I have not examined the contents of the deployed function bundle. Whether `node_modules/prisma`,
  `@prisma/config`, or `effect` are copied into it (file tracing normally follows imports only) is unverified.
  Present in the bundle but never loaded is not exploitable, but should be confirmed.
- The advisory text was read from the GitHub advisory database; the affected `Schema.TemplateLiteral` function was
  not audited in `effect` source. Whether Prisma's own config schema uses it is unknown.
- The `undici` advisories include a TLS-related one. `undici` is only present via the unused `@nestjs/mau`; it is
  not loaded at runtime (not in the trace above). Application HTTP and database traffic do not use it.
- `npm audit` data changes daily; counts above are a snapshot.

## Mitigation options (none applied)

1. **Do nothing now; track upstream (recommended).** Re-run `npm audit` at the start of each milestone and when a
   stable Prisma release newer than 7.10.1 appears. At the time of writing, `prisma@latest` is `8.0.0-rc.43` (a
   release candidate, not accepted) and 7.x has only `7.11.0-dev.*` builds.
2. **npm `overrides` for `effect` (`3.22.6`).** Would clear the three high findings, but `@prisma/config` pins
   `effect@3.20.0` exactly. Forcing a different version is unsupported by Prisma and could break the CLI's config
   loading; it must be tested (validate, generate, migrate status) and approved first.
3. **Remove unused `@nestjs/mau`** from `devDependencies` (scaffold leftover, not used). It would clear 5 of the 7
   dev-only findings (`@nestjs/mau`, `inquirer`, `external-editor`, `tmp`, `undici`). Needs approval because it
   modifies dependencies.
4. **`@nestjs/cli` / `minimatch`:** a non-major update is reported as available; apply only with approval and a
   full lint/test/build run.
5. **Confirm Vercel bundle contents** (build log or function file listing) to close the packaging uncertainty. Needs
   access to Vercel; the owner can check it.
6. Do **not** apply `npm audit fix --force` or the suggested `prisma@6.12.0` downgrade.

## Recommended follow-up

- Owner decision (tracked as OQ-014 in [OPEN_QUESTIONS.md](./OPEN_QUESTIONS.md)): approve or decline options 2 to 5.
- Re-run `npm audit` and `npm audit --omit=dev` at each stage gate and update this page.
- Install scripts of `prisma` and `@prisma/engines` are blocked by npm 11's default policy; the CLI works anyway.
  Do not enable lifecycle scripts globally; investigate only if a clean install or Vercel build fails.
