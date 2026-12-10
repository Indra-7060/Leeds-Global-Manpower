# Vercel deployment guide and safety checklist

> Status: **nothing from the `development` branch has been pushed or deployed.** The live website and production database have not been touched. No Vercel setting or environment variable was changed.

## What is connected today
Two Vercel projects build this GitHub repository (team `indragawade-4854s-projects`):
| Project | Role (to be confirmed by the owner) |
|---|---|
| `leeds-global-manpower-ebd5` | live website |
| `leeds-global-manpower` | second project connected to the same repository |

Both build the **Next.js app at the repository root** (`npm install` → `prisma generate`; `npm run build` → `sync-offline` + `next build`). The build does **not** run database migrations or seeds. `server/` and `apps/` are excluded from the root TypeScript and ESLint configuration and are not deployed by these projects.

## How Vercel treats a push of `development`
* Vercel deploys the project's **Production Branch** (normally `main`) to production. Any other branch pushed to GitHub gets a **Preview deployment** (its own URL), unless deployments for that branch are disabled.
* A Preview deployment uses the environment variables assigned to the **Preview** environment. If `DATABASE_URL` was saved for "All Environments" (or Preview), **the preview would connect to the production database.**

### Why that matters here
The `development` code expects the new tables/columns from the additive migrations. If a preview connected to the production database (which does not have them yet), pages would fail to load, and any data entered in the preview would land in production. Either outcome must be avoided.

## Owner's checklist before pushing (for **each** of the two projects)
1. **Settings → Git → Production Branch** = `main`. (Not `development`.)
2. **Settings → Environment Variables**: open `DATABASE_URL`, `SESSION_SECRET`, `DATA_KEY`:
   * Production values must be scoped to **Production only**.
   * For Preview, either no `DATABASE_URL` at all (preview fails safely) or a **separate preview database** — e.g. a Preview variable limited to Git branch `development`.
   * Preview should use its own `SESSION_SECRET`; `DATA_KEY` for preview must not be the production key.
3. Decide whether `development` should build previews at all:
   * **Option A — no previews for `development`** (simplest, safest). Either set **Settings → Git → Ignored Build Step** in the dashboard, or add a `vercel.json` with `{"git": {"deploymentEnabled": {"development": false}}}` (Vercel documents this setting under *Project configuration → Git configuration*; it applies to every project that builds the repo). *Not added yet: only with your approval.*
   * **Option B — previews with a separate preview database**: create a small hosted MySQL database for preview, apply all migrations to it (`npm run db:migrate` with that URL), seed demo data, and add it as a Preview-only, branch-`development` `DATABASE_URL`.
4. Deployment Protection: keep Vercel Authentication on for preview URLs so the public cannot open them.
5. Note the current production deployment (Deployments tab) so it can be rolled back instantly if ever needed.

## Verifying production stays unchanged
* Before and after the push: Deployments tab of both projects → the **Production** deployment id/commit must stay the same (`main` @ its current commit).
* A push of `development` must only create Preview entries (or none, with Option A).
* Production database: no migration is run by the build; row counts and the `_prisma_migrations` table stay the same (owner can compare before/after).

## Is a `vercel.json` needed?
Not strictly: with Production Branch = `main` and correctly scoped variables, a push of `development` cannot change production. The `deploymentEnabled` setting only adds a second safeguard against previews. It is supported by Vercel (verified in the official documentation) but was **not** added, as instructed.

## Hosting the new API and websites (future, needs approval)
The API (`server/`) holds Socket.IO connections and background reminders, so it needs a long-running Node host (e.g. a VPS, Render, Railway, Fly.io) — not Vercel Functions. The two Vite websites are static builds (`apps/crm/dist`, `apps/erp/dist`) and can be hosted on Vercel as **separate new projects** (root directory `apps/`, because both depend on the `@lgm/shared` workspace; build command `npm run build -w crm` or `-w erp`) with an `/api` rewrite to the API host. Required API variables: see `server/.env.example` (`COOKIE_SECURE=true`, exact `CORS_ORIGINS`, `TRUST_PROXY` behind a proxy). None of this has been set up.

## Update — remediation round
* `vercel.json` at the repository root now contains `{"git": {"deploymentEnabled": {"development": false}}}` (Option A). Pushing
  `development` must therefore create **no** deployment in either project. Verify this in each project's Deployments tab after the push.
* Next.js session cookies now carry a password version. After the next production deployment every user signs in once.
* The Express API (`server/`) checks at start-up that it can read the data the Next.js app wrote. On its host set
  `NODE_ENV=production`, `DATABASE_URL`, `JWT_ACCESS_SECRET`, `CORS_ORIGINS`, `COOKIE_SECURE=true`, and **the same**
  `DATA_KEY` (or `SESSION_SECRET`) and `STORAGE_DRIVER` (`db` when the Next.js app runs on Vercel) as the Next.js project —
  copy them, never generate new ones. With a mismatch the API refuses to start and names the problem (values are never printed).
* Production database: back it up, review the pending additive migrations (`prisma/migrations`, from `d06a95a` onwards), then run
  `npm run db:migrate` against it — only with the owner's explicit approval.
