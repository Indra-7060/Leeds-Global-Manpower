# Project Audit — Leeds-Global-Manpower (branch `development`)

Audit date: 2026-12-10, on the MacBook. Source: fresh clone of `https://github.com/Indra-7060/Leeds-Global-Manpower.git`.

`main` is at `a8a7b18`. The tree was clean and there were no uncommitted changes. Local branch `development` was created from `main` and has **not** been pushed yet.

## 1. What is in the repository today

| Area | Finding (verified from source) |
|---|---|
| Framework | **Next.js 16.4.5** (App Router, TypeScript, server actions). One full-stack app at the repo root; no separate backend |
| Database | **Prisma 7.10** with `@prisma/adapter-mariadb` on MySQL/MariaDB. 35 models, 5 additive migrations. Local XAMPP; hosted MySQL/TiDB on Vercel |
| Data separation | Every business table has a `workspace` column (`demo` / `live`) |
| Auth | Signed JWT cookie (`jose`, HS256, 8 h, httpOnly, SameSite=Lax) and `bcryptjs` passwords. **No refresh-token sessions** |
| Roles | `md` (Managing Director), `nitija` (Admin Manager), `staff` (Operations). The MD edits a role × module access matrix (`RoleAccess`). The finance wall is enforced on the server |
| ERP modules | Client CRM, Visits & Follow-ups (basic), Demand Letters, Manpower Orders, Overseas Agencies, Candidates & CVs (stage workflow, duplicates, undo), Interviews, Visa/QVC/RTP, Deployment, Tickets & Arrival, Warranty, Service Charges, Domestic (sponsors, payments, 9-month guarantee), Corporate (vacancies, candidates, placement fees), Tasks & Alerts, Automations, Contract Library (encrypted, versions, ZIP), Master Recruitment Report, Reports & Alerts, Excel Import Center, CV Intake, keyword reports, Credentials Register, Private Finance, Settings |
| Files | `StoredFile` model. Contract files are stored on disk or in the database (encrypted, `DATA_KEY`) |
| Tests | 56 vitest unit tests plus about 75 database checks (`test:v8`). Not re-run yet on this Mac |
| Static apps | `scripts/sync-offline.mjs` copies `Leads_Global_ERP_Final/` → `/offline/final`, `Reusable_ERP_Master_Template/` → `/offline/template` and `ERP_Analysis_And_Documentation/` → `/offline/docs` (no login). `static-prototype/` is **not** served; it is the archived V6 behaviour reference |
| Deployment | Vercel, deploying `main` to production (`leeds-global-manpower-ebd5.vercel.app`). No `vercel.json`: Next.js defaults, so **every pushed branch gets a Preview deployment**. Previews do not touch production, but they use the **Preview** environment variables, which may point at the same database. Needs checking in the Vercel dashboard |

## 2. Gaps against the new client requirements

**Marketing CRM — none of these exist in the repository**
- Separate marketing website with Marketing Admin and Marketing Executive roles
- 10 executive logins (5 live, 5 placeholder)
- Office attendance check-in/out
- Company-visit check-in/out (the current `Visit` table has a date only)
- Contact person and visiting-card upload
- Follow-up schedule options (2 days to 4 months, not available, custom) and **persistent reminders**
- Live executive dashboard (Socket.IO)
- Per-executive performance reports
- Leads with a unique reference
- CRM → ERP lead conversion with transfer history and retry

**Recruitment ERP — exists but differs from the requirement**
- No marketing-lead inbox or conversion.
- The nine-step tracker (Interview → … → Deployed) is partly covered by candidate `status` + `TravelRecord`. Offer letter and medical are missing as tracked steps.
- No candidate document store (passport, offer letter, medical, QVC, visa, residence permit, ticket) with versions or verification.
- No `.eml`/`.mbox` e-mail extraction. CV intake is upload/paste only.
- No online-vs-direct interview record with travel cost.
- No agency-order payment ledger with a 12-month cost tracker. `AgencyAllocation`/`FinanceAllocation` are deposit allocations.

**Target stack mismatch**
- The client asked for **React + Vite, Express REST, Socket.IO, MySQL 8.4, JWT + refresh sessions, two separate websites, one shared backend**.
- The repository is one Next.js full-stack app.
- Vercel's serverless functions cannot keep the long-lived Socket.IO connections the live dashboard needs. The shared Express backend would need a Node host (for example Render, Railway, Fly or a VPS). The two React sites can stay on Vercel.

## 3. Work already prepared (outside this repository)

In `~/Desktop/leads /` the following was written and is **not yet tested end-to-end**:
- An Express 5 + Prisma + Socket.IO backend:
  - auth with refresh-token rotation, Argon2id passwords and RBAC
  - CRM attendance, visits, follow-ups, leads, dashboard and reports
  - ERP companies, orders, visa quotas, candidates, documents, `.eml`/`.mbox` import, IMAP structure, submissions, interviews and the nine-step tracker
  - lead conversion with duplicate guard, failure record and retry
- Its own 32-table schema.
- A local MySQL 8.4 instance.

It can be merged into this repository, but its schema must be **reconciled with the 35 existing tables** (additive migrations only) rather than replacing them.

## 4. Migration options (decision needed — see final section of the chat)

**A. Incremental migration inside this repository (recommended)**
- Add `server/` (Express + Socket.IO) using **this** Prisma schema, extended with additive migrations for the CRM, leads and documents.
- Add `apps/crm` and `apps/erp` (Vite + React + Tailwind).
- Reuse the pure domain logic in `src/lib/domain` (lifecycle, rules, metrics).
- Port the ERP screens module by module.
- The Next.js app stays in the repository and keeps serving production from `main` until cut-over is approved.
- No data is dropped. Existing records are read through the same tables.

**B. Stay on Next.js**
- Add the Marketing CRM as a second Next.js site or route group and extend the ERP in place.
- Fastest, and it stays Vercel-compatible.
- It does not meet the Express / Vite / Socket.IO target. Real-time would need polling or a hosted pub/sub.

**C. Hybrid**
- New Express backend + Vite CRM now.
- The existing Next.js ERP stays as-is on the same database. Lead conversion writes into its `clients`/`orders` tables.
- Porting the ERP to Vite comes later.
- There are temporarily two server runtimes.

## Update — 2026-12-10
Development continued on the local `development` branch (nothing pushed or deployed). Current state: `REQUIREMENT_COMPLETION_MATRIX.md`; tests: `TESTING_REPORT.md`; deployment safety: `VERCEL_DEPLOYMENT_GUIDE.md` and `GITHUB_WORKFLOW.md`.
