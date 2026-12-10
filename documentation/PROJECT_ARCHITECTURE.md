# Project architecture

Leeds Global Manpower now has **one repository, one MySQL database and three web front-ends**:

| Part | Folder | Technology | Who uses it | Port (local) |
|---|---|---|---|---|
| Existing operations app (unchanged workflow) | repository root (`src/`, `prisma/`) | Next.js 16, Prisma 7, MariaDB adapter, bcrypt sessions | MD, Nitija, staff | 3000 |
| Shared API | `server/` | Express 5, Socket.IO, Zod 4, Prisma (same generated client), JWT + refresh cookies, Argon2 | both new websites | 4000 |
| Marketing CRM website | `apps/crm/` | React 19, Vite 8, Tailwind 4, react-router | marketing admin + 10 executive slots | 5173 |
| Recruitment ERP website | `apps/erp/` | React 19, Vite 8, Tailwind 4, react-router | MD, Nitija, recruitment admin/team | 5174 |
| Shared UI library | `apps/shared/` (`@lgm/shared`) | React components, API client, auth, realtime hook | CRM + ERP | — |

```
 Marketing CRM (5173) ─┐                       ┌─ Next.js app (3000, Vercel today)
                       ├─ /api ─► server (4000) ┤
 Recruitment ERP (5174)┘   JWT   Express +      └──────────┐
                                 Socket.IO                 ▼
                                      └──────► MySQL 8.4 / MariaDB (one schema: prisma/schema.prisma)
```

## Why this shape (approved "incremental migration")
* The Next.js app keeps running exactly as before; nothing it uses was removed or renamed. All schema changes are **additive** (new tables, new nullable/defaulted columns).
* The new API reuses the Next.js domain rules (`src/lib/domain/rules.ts`, `src/lib/config.ts`) so candidate codes, duplicate keys and country names stay identical in both systems.
* Each website gets its own login (`/api/crm/auth`, `/api/erp/auth`), its own JWT audience (`lgm-crm` / `lgm-erp`) and its own refresh cookie (`lg_rt_crm` / `lg_rt_erp`). A marketing executive can never open the ERP and vice versa.

## Roles and permissions (`server/src/lib/roles.ts`)
| Role | Website | Key permissions |
|---|---|---|
| `md` | both | everything |
| `nitija` | both | CRM admin + ERP admin, finance, delete, workspace switch |
| `staff` | ERP | ERP access, convert leads |
| `mkt_admin` | CRM | CRM admin, reports, manage CRM users, send leads |
| `mkt_exec` | CRM | own visits/attendance/follow-ups, send leads |
| `rec_admin` | ERP | ERP admin, finance, manage ERP users, delete, convert leads |
| `rec_team` | ERP | ERP access, convert leads (money fields hidden) |

Legacy roles keep bcrypt (cost 12) so they can still sign in to the Next.js app; new roles use Argon2id.

## Business flow (client's order)
1. **CRM**: executive marks attendance (separate from visits) → checks in at a company (GPS) → checks out with outcome, person met, requirements, visiting card, follow-up schedule (2 days / 1 week / 1–4 months / not available / custom).
2. **Lead** (Order Confirmed / requirement) is sent to the ERP.
3. **ERP**: lead → order conversion (company is created or matched) → companies & orders → CV intake / e-mail extraction → CV submissions → interviews → agency orders & payments (12-month cost tracker) → candidates & documents with the V4 nine-step tracker (Interview, Offer Letter, Medical, QVC, Visa, Residence Permit, Ticket, Arrival, Deployed).

Realtime: the API emits `visit:changed`, `lead:changed`, `order:changed`, `candidate:changed`, `finance:changed`, `notification`, etc. to the right rooms; the websites refresh affected screens (`useRealtime`).

## Important rules enforced by the API
* Candidate stage only moves forward; the tracker's `currentStep` = first step not DONE (else `COMPLETE`); rejected candidates' trackers are closed (409).
* Payments are cancelled, never deleted. Money fields are removed from responses for users without `erp.finance`.
* Uploads are checked by content (magic bytes), not by file name.
* `workspace` (`demo` / `live`) separates demonstration data from real data, as in the Next.js app.

## Legacy data
`server/src/services/legacyImport.ts` copies Marketing CRM V2 and Recruitment ERP V4 localStorage backups into MySQL (see `MIGRATION_REPORT.md`).

## Hosting status
Only the Next.js app is deployed (Vercel). The API and the two Vite websites are **not deployed**; they need a Node host for Socket.IO/long-running processes. See `VERCEL_DEPLOYMENT_GUIDE.md`.
