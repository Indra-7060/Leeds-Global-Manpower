# Production deployment runbook — CRM + Recruitment ERP (prepared 2026-12-11, not executed)

> **Status: plan only.** Nothing here has been run. Every step marked **[APPROVAL]** needs the owner's explicit go-ahead.
> Environment variables are listed by **name only**; values live in the host's secret store and are never written to the
> repository, to chat, or to reports. The existing Next.js release (Vercel + TiDB) has its own gated procedure in
> `VERCEL_DEPLOYMENT_GUIDE.md` §4. This runbook covers the **Express API + Marketing CRM + Recruitment ERP**, which are not deployed
> anywhere today.

## 1. What runs where

| Part | Code | Runtime need | Recommended host |
|---|---|---|---|
| Public website + current ERP (Next.js) | repo root | Vercel (unchanged) | Vercel (existing) |
| Express API (CRM + ERP backend) | `server/` | Long-running Node 20+ process: WebSockets (Socket.IO), reminder job every 60 s, session re-check every 60 s | A Node host with a **persistent disk** (VPS, Render / Railway / Fly.io with a volume). **Not** Vercel serverless |
| Marketing CRM website | `apps/crm` (Vite, static) | Static files | Same host behind the reverse proxy, or any static host on the same site |
| Recruitment ERP website | `apps/erp` (Vite, static) | Static files | As above |
| Database | Prisma / MySQL | Shared with Next.js (TiDB Cloud) | Existing TiDB instance, after Gate 1 |
| Uploads (visiting cards, CVs, candidate / module documents) | `UPLOAD_DIR` | Persistent, **backed-up** disk | Host volume + nightly off-host backup |
| Contract files | `STORAGE_DRIVER=db` → table `stored_files` | In the database | TiDB (counts against the 5 GiB Starter limit) |

## 2. Domains and cookies

- The websites call relative `/api` paths, and the refresh cookie is `SameSite=Strict`. Websites and API must therefore be on **the same site**. Either:
  - **(a)** one host: `crm.<domain>` and `erp.<domain>` serve the static builds, each reverse-proxying `/api` and `/socket.io` to the API; or
  - **(b)** subdomains of one registrable domain, with `CORS_ORIGINS` listing both website origins.
- HTTPS everywhere (`COOKIE_SECURE=true`). Domain choice = client decision #20.

## 3. Environment variables (names only)

Template: `server/.env.example`. All values come from the host's secret store.

| Variable | Production setting / rule |
|---|---|
| `NODE_ENV` | `production` |
| `API_PORT` | port behind the proxy |
| `APP_TIMEZONE` | Qatar time zone (current default) |
| `DATABASE_URL` | production TiDB connection string with TLS (`sslaccept=strict`); the same database as Vercel |
| `JWT_ACCESS_SECRET` | **new**, API-only, ≥ 32 random characters |
| `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_DAYS` | keep the defaults unless the client asks otherwise |
| `COOKIE_SECURE` | `true` |
| `CORS_ORIGINS` | the exact CRM and ERP website origins |
| `DEFAULT_WORKSPACE` | `live` |
| `TRUST_PROXY` | set to match the proxy (e.g. one hop). **Required** so the per-IP limits and lockouts see the real client address (decision #23) |
| `UPLOAD_DIR`, `MAX_UPLOAD_MB` | path on the persistent volume; size limit |
| `DATA_KEY`, `SESSION_SECRET` | **copied from Vercel Production, never generated**. The API refuses to start on a mismatch |
| `STORAGE_DRIVER`, `STORAGE_DIR` | `db` (contract files shared with Vercel); `STORAGE_DIR` unused with `db` |
| `REMINDER_INTERVAL_SECONDS` | default 60 |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_SECURE`, `IMAP_USER`, `IMAP_PASSWORD`, `IMAP_MAILBOX` | only after decision #21 (authorised mailbox) |
| `VITE_API_URL` (website build) | empty for option (a), same-origin `/api` |

## 4. Order of release (each line is a separate approval)

1. **[APPROVAL] Client decisions** that block production: #20 hosting / domain, #19 executive identities (`CLIENT_DECISIONS_REQUIRED.md`).
2. ~~**[APPROVAL] Commit** the reviewed working tree on `development`.~~ **Done:** `adf861b` (local, not pushed). Pushing
   `development` is a separate approval.
3. **[APPROVAL] Gate 1 — database:** backup, restore test, fingerprint, `prisma migrate deploy` (`PRODUCTION_MIGRATION_REVIEW.md` §4). Needed by both the Next.js release and the API.
4. **[APPROVAL] Gate 2 — merge** `development` → `main`.
5. **[APPROVAL] Gate 3 — Vercel production deploy** of Next.js (`VERCEL_DEPLOYMENT_GUIDE.md` §4).
6. **[APPROVAL] Provision the API host:** Node 20.19+ (`server/package.json` engines), persistent volume for `UPLOAD_DIR`, process manager (systemd / PM2 / platform service) running `npm run start` in `server/` (not the dev watcher), and health check `GET /api/health`.
   The API imports the root Prisma client (`src/generated/prisma`) and `src/lib`, so the host needs **the whole repository**: run
   `npm ci` at the root (its `postinstall` runs `prisma generate`) and `npm ci` in `server/`. `npm run start` runs `tsx`, a
   dev dependency of `server/`: do not install with `--omit=dev` (or move `tsx` to dependencies in a reviewed change).
7. **[APPROVAL] Set the API variables** (§3) in the host's secret store; copy `DATA_KEY` / `SESSION_SECRET` from Vercel without displaying them.
8. **Build the websites:**

   ```bash
   npm --prefix apps/erp run build
   ```

   ```bash
   npm --prefix apps/crm run build
   ```

   Upload the `dist/` folders and configure the proxy (`/api`, `/socket.io` → API with WebSocket upgrade).
9. **[APPROVAL] Start the API**; check its log for the start line, with no key or storage mismatch.
10. **Smoke test** (production, live workspace, no test data written):
    - sign in as the MD on both websites; refresh the page (session kept); sign out;
    - wrong password → refused; the 6th wrong attempt → locked for 15 minutes; the MD can unlock;
    - an executive with a real identity: check in / check out of the office, then cancel nothing;
    - ERP lists open with existing data; one file download works; the bell connects (live updates).
11. **[APPROVAL] Accounts:** create or rename executives #1–#5 from decision #19; set first-login passwords out of band; keep the placeholders #6–#10 unable to sign in.
12. **Hand-over:** backups scheduled (database: TiDB automatic + monthly encrypted dump; uploads: nightly off-host copy), monitoring (uptime check on the health URL; disk-space alert on the volume).

## 5. Rollback

- **API / websites:** stop the API process, or point the proxy back to a maintenance page. The Next.js site is independent and keeps working.
- **Next.js:** promote the previous Vercel deployment.
- **Database:** none needed. The migrations are additive and the old code runs on the new schema (rehearsed); see `PRODUCTION_MIGRATION_REVIEW.md` §5.

## 6. Hosting checklist (12 items)

| # | Item | Status |
|---|---|---|
| 1 | Host chosen (long-running Node + WebSockets) | **Open — decision #20** |
| 2 | Domain / subdomains and DNS | Open — decision #20 |
| 3 | HTTPS certificates | Open (automatic on most hosts) |
| 4 | Persistent, backed-up volume for `UPLOAD_DIR` | Open |
| 5 | Reverse proxy for `/api` and `/socket.io` (WebSocket upgrade) | Open |
| 6 | Secrets set by name (§3), `DATA_KEY` / `SESSION_SECRET` copied from Vercel | Open |
| 7 | `TRUST_PROXY` correct; request limit reviewed for the office NAT (decision #23) | Open |
| 8 | Process manager with restart on failure; one instance first | Open |
| 9 | Database migrated (Gate 1) | Open — approval |
| 10 | Backups: database dump schedule + uploads off-host | Open |
| 11 | Monitoring: uptime + disk + error log retention | Open |
| 12 | Smoke test (§4 step 10) and sign-off | Open |
