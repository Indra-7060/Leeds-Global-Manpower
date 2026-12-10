# Vercel deployment guide and release procedure

> **Status (2026-12-10):** `development` is pushed to GitHub (`e8bc797` + release-preparation commit). **Nothing is merged into
> `main`, nothing is deployed, the production database is untouched**, and no Vercel setting or environment variable was changed.
> Phase 1 = the Next.js website only. The Express API and the Marketing CRM / Recruitment ERP websites are a later phase (section 6).

## 1. Verified configuration
| Item | Value | Verified by |
|---|---|---|
| Vercel project | `leeds-global-manpower-ebd5` (team `indragawade-4854s-projects`), the live site | Owner, dashboard |
| Second project `leeds-global-manpower` | Not found by the owner. GitHub shows it **did** deploy `main` (`a8a7b18`) on 2026-11-11 next to `-ebd5`. | GitHub commit statuses |
| Production Branch / Git repository | `main` / `Indra-7060/Leeds-Global-Manpower` — correct | Owner |
| Current production deployment | `main` @ `a8a7b18`, Ready, 2026-11-11 | Owner + GitHub status |
| `DATABASE_URL`, `SESSION_SECRET`, `DATA_KEY` | Scoped to **Production only** (not Preview) | Owner |
| `STORAGE_DRIVER` | Not set. **Correct as is:** on Vercel the code defaults to `db` (`src/lib/repo/contracts.ts:21`). Setting it to `db` would only make that explicit; never `disk` on Vercel. | Code |
| Deployment Protection | Standard Protection | Owner |
| `development` deployments | Disabled by `vercel.json` (`git.deploymentEnabled.development = false`); the push of `e8bc797` created **no** deployment | GitHub commit statuses |
| Environment variables the new code reads | Same nine names as `main` (`DATABASE_URL`, `SESSION_SECRET`, `DATA_KEY`, `STORAGE_DRIVER`, `STORAGE_DIR`, `DB_POOL`, `DB_CONNECT_TIMEOUT_MS`, `NODE_ENV`, `VERCEL`) — **nothing new to configure** | Code diff |
| Build | Clean checkout of `development` → `npm ci` → `npm run build`: OK, 43 pages (same steps as Vercel). The build runs **no** migrations or seeds. | Local run |
| Database | MySQL-compatible over TLS; `src/lib/db-config.ts` mentions TiDB in Singapore — **owner to confirm the provider** (it decides the backup steps) | Code |

**Open before the merge:** confirm `leeds-global-manpower` is really gone (Vercel team switcher, and GitHub → repository
Settings → GitHub Apps → Vercel → repository access). If it still exists anywhere, a merge into `main` deploys it too.

## 2. Preview isolation (why a preview cannot reach production data)
1. The production secrets exist only in the Production environment, so any preview has no database and no keys and fails safely.
2. `development` builds nothing (including a pull request from `development` to `main`).
3. Previews of any other branch are behind Standard Protection (Vercel sign-in).
4. Rule: never add `DATABASE_URL` / `DATA_KEY` / `SESSION_SECRET` to the Preview scope. A preview database, if ever wanted, must be a separate database.

## 3. What this release changes for the live site
Full diff `main...development`: 242 files. Vercel builds only the Next.js app: 22 files in `src/`, `prisma/`, `package.json`,
`tsconfig.json`, `vercel.json`, 5 unused template images removed from `public/`. `server/`, `apps/`, `tests/`, `documentation/`
are in the repository but are not built or served by Vercel.

| # | Change visible to users | Effect on today's production data |
|---|---|---|
| 1 | **The new code needs the four migrations** (it reads e.g. `users.mustChangePassword`). Deploying before migrating would break every page. | Order fixed below: migrate first, deploy second |
| 2 | **Everyone signs in again once** (session cookie now carries a password version) | All users |
| 3 | Changing your password signs out your other sessions; a password change/reset, deactivation or deletion ends existing sessions | — |
| 4 | Accounts with the CRM/ERP roles (`mkt_*`, `rec_*`) cannot sign in to this site | None expected: the site has roles `md`, `nitija`, `staff` only (checked in gate 1) |
| 5 | A deposit with *Proposed* or *Approved* allocations becomes read-only in Finance (edit/delete hidden and refused); cancelled entries read-only | Existing allocated deposits are affected |
| 6 | A candidate created from a CV-intake item can no longer be deleted here (same rule as the ERP, which keeps the CV origin) | Existing such candidates are affected |
| 7 | Deletes of clients, orders, candidates, visits, CV items, demand letters, sponsor cases, warranties, placements, vacancies and agencies are refused while CRM/ERP records depend on them, with a plain message | None today (CRM/ERP tables are new and empty) |
| 8 | Service fees: cancelled invoices / archived agreements shown as such, read-only, left out of pickers; demand letters can be archived/filtered | None today |
| 9 | Contract Library archive now records who archived and a default reason; restore clears them | — |
| 10 | "Clear workspace" also clears the CRM/ERP tables of that workspace (needed because of their foreign keys); it still never touches the other workspace | None today. The A2 policy question on Clear Workspace stays open. |

Totals, dashboards and reports are unchanged (client decision A1 still open).

## 4. Release procedure — three approval gates
Nothing below runs without the owner's explicit approval at that gate. Production credentials are used **only by the owner on a
trusted computer**; they are never pasted into a chat, a file in the repository, or a command line that is logged.

### Gate 1 — database (backup, restore test, migration)
Do it at a quiet time (nobody entering data), so the before/after comparison is meaningful.

**1a. Backups (two independent copies)**
* Provider backup: in the database provider's console take a manual backup/snapshot now, or note the time of the latest automatic
  backup and how a restore is started (TiDB Cloud: cluster → *Backup*).
* Logical dump on the owner's computer (MySQL 8 client; the password is asked for, not typed on the command line):
  ```bash
  mysqldump -h <host> -P <port> -u <user> -p --ssl-mode=VERIFY_IDENTITY --ssl-ca=/etc/ssl/cert.pem --single-transaction --set-gtid-purged=OFF --no-tablespaces --column-statistics=0 <database> > lgm-prod-before-release.sql
  ```
  The file contains client personal data and password hashes: keep it encrypted/offline, never commit or upload it.

**1b. Restore test** — proves the dump is complete and restorable, without touching production.
```bash
mysql -h 127.0.0.1 -P 3307 -u <local user> -p -e "CREATE DATABASE lgm_restore_test"
mysql -h 127.0.0.1 -P 3307 -u <local user> -p lgm_restore_test < lgm-prod-before-release.sql
```
Then fingerprint production and compare the restored copy against it (read-only on production; prints counts and hashes only):
```bash
read -rs DATABASE_URL && export DATABASE_URL        # paste the PRODUCTION URL (not echoed)
npx tsx scripts/release/db-fingerprint.mts snapshot prod-before.json
export DATABASE_URL="mysql://<local user>:<local pw>@127.0.0.1:3307/lgm_restore_test"
npx tsx scripts/release/db-fingerprint.mts compare prod-before.json   # expect "all N tables identical" (+ a note that it is another database)
```
Optional rehearsal on the restored copy (still local): `npx prisma migrate deploy`, then the same `compare` → must again say identical.
Delete `lgm_restore_test` afterwards (it holds real data).

**1c. Pre-checks on production (read-only)**
```bash
read -rs DATABASE_URL && export DATABASE_URL        # PRODUCTION URL
npx prisma migrate status
```
Expected: the host/database you intend, **5 migrations applied and these 4 not yet applied**:
`20261210000000_crm_erp_shared_backend`, `20261211000000_legacy_imports`, `20261212000000_manual_archive_cancel`,
`20261213000000_v4_modules_additive`. Anything else (a failed migration, "drift", or "not managed by Prisma Migrate") → **stop**.
Also check that every user role is `md`, `nitija` or `staff` (`SELECT role, COUNT(*) FROM users GROUP BY role;`).

**1d. Migration** (the database operation that needs explicit approval)
```bash
npx tsx scripts/release/db-fingerprint.mts snapshot prod-before.json   # fresh snapshot right before
npm run db:migrate                                                       # = prisma migrate deploy, the 4 files in RELEASE_MIGRATIONS.md
npx prisma migrate status                                                # expect "Database schema is up to date"
npx tsx scripts/release/db-fingerprint.mts compare prod-before.json    # expect "all N tables identical"
```
Then open the live site (still the old code) and check sign-in, Clients, Orders, Finance, Service fees: it must work as before.

**If the migration stops with an error:** do not re-run it. The live site keeps working (the old code ignores the new tables and
columns). Keep the error text, and decide with the developer between finishing the failed statement or restoring the backup.

### Gate 2 — merge `development` into `main`
Preconditions: gate 1 done (`migrate status` up to date on production); section 1 "open before the merge" resolved; final diff reviewed.
* `main` (`a8a7b18`) is an ancestor of `development`, so the merge is a plain **fast-forward**: no rewrite, no force.
* Done through a GitHub pull request `development` → `main` (reviewable, recorded), or `git push origin <commit>:main`.
* **With the current settings, the merge itself starts the production deployment** (Vercel builds every new `main` commit). So
  approving the merge is approving gate 3; both are asked for together.

### Gate 3 — production deployment and checks
1. Vercel → Deployments: the new Production deployment for the merged commit reaches **Ready** (build ~1–2 min).
2. Sign in (everyone has to, once). Open Dashboard, Clients, Orders, Candidates, Finance, Service fees, Demand letters, Contract
   Library, Settings. Check that no page shows an error, and the Vercel runtime logs show no errors.
3. **Rollback:** Vercel → Deployments → previous production deployment (`a8a7b18`) → *Instant Rollback*. No database rollback
   is needed: the old code was tested on the migrated schema. Sessions issued by the new code stay valid in the old code.

## 5. After the release
Update `PROGRESS_REPORT.md` with the production deployment id, the migration time and the fingerprint result. Keep
`prod-before.json` with the release notes; delete local copies of the dump when the provider backup is confirmed.

## 6. Later phase — Express API, Marketing CRM, Recruitment ERP (not part of this release)
* The API needs a long-running Node host with WebSockets (Socket.IO) and a **persistent, backed-up disk** for `UPLOAD_DIR`
  (visiting cards, candidate/CV/module documents live only there; only contract files are in the shared database store).
* The two websites call relative `/api` paths and the refresh cookie is `SameSite=Strict`: serve the websites and the API from the
  same site (one server with a reverse proxy, or subdomains of one custom domain).
* API variables (`server/.env.example`): `NODE_ENV=production`, production `DATABASE_URL`, **the same** `DATA_KEY` and
  `SESSION_SECRET` as Vercel (copied, never generated), `STORAGE_DRIVER=db`, a new API-only `JWT_ACCESS_SECRET` (≥ 32
  characters), `CORS_ORIGINS`, `COOKIE_SECURE=true`, `TRUST_PROXY` behind a proxy, `DEFAULT_WORKSPACE=live`, `IMAP_*` only
  for mailbox sync. With a key or storage mismatch the API refuses to start and says why (values are never printed).
