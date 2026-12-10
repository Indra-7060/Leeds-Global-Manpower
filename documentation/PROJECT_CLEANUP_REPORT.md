# Project cleanup report

Date: 10 December 2026 · Branch: `development` · Approach: careful, not aggressive. When in doubt, a file was **kept and listed here**.

Nothing was deployed. Vercel settings, the `main` branch and the production database were not touched. All database work ran on the local MySQL on `127.0.0.1:3307` only.

## 1. Safe checkpoint

| Step | Result |
|---|---|
| Branch | `development` (created from `main` @ `a8a7b18`) |
| Working tree before cleanup | Uncommitted migration work (server/, apps/, additive Prisma migration, two small Next.js auth changes) |
| Checkpoint | Local commit `81efea3` "Checkpoint: shared CRM/ERP API, additive schema migration, CRM website (WIP)". Before committing I checked that no `.env`, key, upload or build output was staged. |
| Earlier backup | Original `prisma/schema.prisma` copied before the schema change (session scratchpad) |

## 2. Files removed

| File | Why it is safe to remove | Recovery |
|---|---|---|
| `src/components/SubTabs.tsx` | Not imported anywhere: no static, dynamic or string reference in `src/`, `tests/`, `prisma/` or `scripts/`. Left unused by the sidebar redesign (v3). | `git show a8a7b18:src/components/SubTabs.tsx` |
| `public/file.svg`, `globe.svg`, `next.svg`, `vercel.svg`, `window.svg` | Default `create-next-app` icons. No reference anywhere in the repository, including the static apps. The app's icons come from components, not these files. | `git checkout a8a7b18 -- public/<name>.svg` |

## 3. Dependencies

| Package | Action | Evidence |
|---|---|---|
| `zod` (root `package.json`) | **Removed** from the Next.js app's dependencies | Not imported by any Next.js source, test or script; the Next.js app validates with its own `src/lib/forms.ts`. The API (`server/`) has its own `zod` dependency. `zod` stays in the lockfile as a dev-only transitive dependency of `eslint-config-next`, so the lockfile changed only in 3 lines. |
| `socket.io-client` (server dev dependency) | **Kept, now used** | It was unused. A real test (`server/test/realtime.test.ts`) now uses it to check that sockets refuse missing or invalid tokens and keep the two websites' events apart. |
| `server` npm script `import:legacy` | **Removed** | It pointed to `src/importLegacy.ts`, which does not exist yet. It will be added back together with the localStorage importer. |

All other root dependencies were confirmed in use: `@prisma/client` (runtime of the generated client), `@prisma/adapter-mariadb`, `bcryptjs`, `dotenv` (`prisma.config.ts`), `exceljs`, `jose`, `jszip`, `next`, `prisma`, `react`, `react-dom`, `server-only`, plus dev tooling. Every API dependency (`argon2`, `bcryptjs`, `cookie-parser`, `express`, `express-rate-limit`, `file-type`, `helmet`, `imapflow`, `jsonwebtoken`, `mailparser`, `mammoth`, `multer`, `socket.io`, `unpdf`, `zod`, `supertest`) is imported.

**Lockfile note.** The local npm (11.8.0) drops the `libc` (glibc/musl) markers from the existing root lockfile. Vercel's Linux build uses those markers to choose native binaries, so the root lockfile was **edited surgically**, not regenerated. This keeps the deployment's install behaviour unchanged.

**Outdated packages (not upgraded, for information).** next 16.4.5 → 16.5.1, react/react-dom 19.3.0 → 19.3.1, jose 6.2.15 → 6.3.1, dotenv, vitest, and @types patches. eslint 10, TypeScript 7 and Prisma 8 (still an RC) are major upgrades and need their own change. No framework was upgraded.

## 4. Duplicate code removed / code changes

| Change | Detail |
|---|---|
| `norm()` duplicated in the API | `server/src/lib/http.ts` now re-exports the Next.js helper `src/lib/util.ts#norm` (a pure function with no imports). Company and agency name keys can no longer drift between the two apps. |
| Kept on purpose: `nextNumber()` | The same counter logic exists in `src/lib/repo/mutations.ts` and `server/src/services/numbering.ts`. The Next.js file imports `server-only` and the Next.js Prisma singleton, so the API cannot import it. The copy is 3 lines and both use the same `counters` rows. |
| **Bug fixed: "Clear workspace" / "Reset demo"** | `src/lib/repo/seed.ts#clearWorkspaceData` did not know the tables added by the migration. Several of them point at clients, agencies and orders with `RESTRICT`. So once a workspace held CRM/ERP website data (an agency order, a lead…), the Next.js **Settings → Reset demo / Clear workspace** action failed with a foreign-key error. Those tables are now cleared first, in dependency order. Users and notifications (not workspace data) are untouched, as before. Covered by a new test (`server/test/workspace-clear.test.ts`). |
| Test isolation | The CV e-mail import test used a fixed passport number and failed on the second run against the same test database. It now uses a unique number per run. |
| Type safety | `server/tsconfig.json` and `server/vitest.config.ts` resolve the Next.js `@/` alias, so the API tests can call the Next.js helpers type-checked. |

No working module was rewritten for style.

## 5. Configuration changes

| File | Change |
|---|---|
| `eslint.config.mjs` | Ignore `static-prototype/**` (archived V6 browser prototype: plain browser scripts and CommonJS tools, kept unchanged as the behaviour reference). Ignore `public/offline/**` (git-ignored copy generated by `scripts/sync-offline.mjs` on every dev/build). Before: `npm run lint` failed with **18 errors / 20 warnings**, all in the archived prototype, and with **26 errors / 60 warnings** after a build. After: **0 problems**. |
| `server/package.json`, `server/tsconfig.json`, `server/vitest.config.ts` | See sections 3 and 4. |

Unchanged: `next.config.ts`, `prisma.config.ts`, `vitest.config.mts`, `.env.example`, `server/.env.example`, `.gitignore`, Vercel configuration (there is no `vercel.json`).

## 6. Files and folders retained (and why)

| Item | Reason |
|---|---|
| `Leads_Global_ERP_Final/`, `Reusable_ERP_Master_Template/`, `ERP_Analysis_And_Documentation/` | Served on the live Vercel site under `/offline/final`, `/offline/template` and `/offline/docs`, through `scripts/sync-offline.mjs` (predev/prebuild) and the redirects in `next.config.ts`. |
| `ERP_Analysis_And_Documentation/source_copies/` | Copies of the client's original source files. They are excluded from the public copy but kept as a client reference. |
| `static-prototype/` (incl. `dist/` single-file build, `tests/*.json` results) | The README calls it "the reference for behaviour". The JSON results are the evidence behind `docs/04_Testing_Report.md`, and `dist/` is a delivered single-file version. Not served, now excluded from lint. |
| `docs/01…09` | Historical analysis, client questionnaire, requirements and V8 gap analysis. `documentation/` is the new set for the migration; no file in `docs/` is a duplicate, so nothing was removed. |
| `tests/db-integration.ts`, `tests/db-v8.ts` | Useful database scripts (`npm run test:db`, `npm run test:v8`), both still passing. |
| `prisma/seed.ts`, `prisma/set-password.ts` | Used by `npm run db:seed` / `npm run user:password`. |
| `scripts/sync-offline.mjs` | Needed by the deployment (see the first row). |

## 7. Database observations (no change made)

* All 52 Prisma models are referenced by code: the 35 original models by the Next.js app, the 17 new ones by the API. **No model, column or migration is proposed for removal.**
* `prisma validate` passes, and the only new migration is additive (CREATE TABLE, ADD COLUMN, CREATE INDEX, ADD CONSTRAINT).
* Observations for later decisions, **not** deletions:
  1. `visits.salesperson` (text, Next.js) and `visits.userId` (new, API) both identify the executive. The API fills both, so old screens keep working.
  2. Two file stores exist: `stored_files` (encrypted contract files, Next.js) and `file_objects` (CRM/ERP uploads, API). They have different purposes; merging them would need a data migration.
  3. Clearing a workspace removes `file_objects` rows but not the uploaded bytes on the API server's disk (same as today for orphaned files). A cleanup job can be added later.
  4. `notifications`, `refresh_sessions` and `password_reset_tokens` belong to users, not to a workspace, so clearing a workspace leaves them (users are never deleted by that action).

## 8. Risks identified

| Risk | Status |
|---|---|
| Next.js "Reset demo / Clear workspace" fails once the new tables hold data | **Fixed** (section 4) and tested |
| `npm audit --omit=dev` (root): cross-spawn (critical, **Windows-only** command injection), effect (high, Prisma tooling), glob (moderate) | Pre-existing; all in tooling paths. Not auto-fixed, because `npm audit fix` would also rewrite the lockfile (see the lockfile note in section 3). Suggested: a separate dependency-update change. API (`server/`): 0 vulnerabilities. |
| `server/` and `apps/` lockfiles were created with npm 11.8 (no `libc` markers) | Not deployed anywhere yet. Regenerate them on the target platform when the API and websites are deployed. |
| A CRM-only user (Argon2 hash) who tries the Next.js login gets "E-mail or password is incorrect" instead of "this account is for the CRM/ERP websites" | Access is correctly refused; only the wording differs. |
| A preview deployment of `development` would use the preview environment variables (possibly the production database, whose schema does not have the new columns yet) | See the deployment plan; no migration runs during a Vercel build. |

## 9. Tests executed (all actually run, 10 Dec 2026)

| Check | Command | Result |
|---|---|---|
| Unit tests (Next.js) | `npm test` | **69 / 69 passed** |
| Lint | `npm run lint` | **0 problems** (was 18 errors / 20 warnings before) |
| TypeScript (Next.js) | `npx tsc --noEmit` | **pass** |
| TypeScript (API) | `cd server && npx tsc --noEmit -p .` | **pass** |
| Prisma schema | `npx prisma validate` | **valid** |
| Production build | `npm run build` | **pass** (all routes compiled) |
| DB integration (local DB, demo workspace) | `npm run test:db` | **76 / 76 passed**. The first run after the fix showed 2 failures caused by leftover rows from the run that crashed *before* the fix; the next run was clean. |
| V8 DB integration (local DB) | `npm run test:v8` | **95 / 95 passed** |
| API tests (dedicated `_test` database) | `cd server && npm test` | **39 / 39 passed**, run twice in a row to confirm repeatability |
| Startup | `next start` + API `src/index.ts` | Next.js `/login` 200, protected pages redirect to `/login` (307), `/offline/final` 200. API `/api/health` → `{"ok":true,"db":"up"}` |
| Login (browser, Next.js) | Temporary local MD test account | Signed in; dashboard shown; **32 / 32** page routes returned 200 without errors |
| Access separation | Temporary CRM-only account on Next.js login | Refused |
| API logins | `POST /api/crm/auth/login`, `/api/erp/auth/login` | 200 |

The two temporary local accounts were deleted after the checks. Note: `npm run test:db` by design resets the **local** demo workspace and clears the **local** live workspace. That removed the earlier local smoke-test records; no production data is involved.

## 10. Items requiring your approval

1. **Dependency security updates** (`npm audit fix`, including cross-spawn) in a separate change, regenerating the lockfile with an npm that keeps the `libc` markers.
2. **Minor framework updates** (next 16.5.1, react 19.3.1): optional, not needed for this work.
3. **Merging `docs/` into `documentation/`**: I recommend keeping both; `docs/` is the historical record.
4. **Later schema tidy-up** (only after the cut-over and with a data migration): `visits.salesperson` vs `userId`, two file stores. Nothing will be dropped without your explicit approval.
5. **Vercel preview deployments for `development`**: GitHub commit statuses on `main` show **two** Vercel projects building this repository: `leeds-global-manpower-ebd5` (the live site) and `leeds-global-manpower`, under the account `indragawade-4854s-projects`. There is no `vercel.json`, so with Vercel's default Git integration, pushing `development` creates a **preview** deployment in both projects. Production only follows `main`. The Vercel connection available to me cannot see that account, so I could not read the projects' settings. A preview build runs no database migration, but if the preview environment variables point at the production database, the preview site (not the live one) would show errors, because that database does not have the new columns yet. Options: (a) push and accept the previews; (b) you turn off preview deployments for `development` in the Vercel dashboard (Settings → Git → Ignored Build Step), then I push; (c) with your approval I add a `vercel.json` that disables Git deployments for the `development` branch only. **The branch has not been pushed yet.**
