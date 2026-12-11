# Three login roles — permission matrix, dashboards and enforcement

Date: 2026-12-11 · Branch: `development` (local) · Nothing deployed; production and `main` untouched.

The three original login roles stay the foundation: **Managing Director** (`md`), **Admin Manager — Nitija** (`nitija`) and
**Operations Staff** (`staff`). No role was added, renamed or replaced. The CRM / ERP-only roles that already existed
(`mkt_admin`, `mkt_exec`, `rec_admin`, `rec_team`) are unchanged.

## 1. Audit of what existed

| Area | Finding |
|---|---|
| Client documents | V6 only restricts **Finance** for staff (`docs/01_Technical_Analysis_of_V6.md`). V8 adds: finance, fees, commission, balances and exports for **MD + Nitija only**; MD approves allocations. Everything else about Nitija vs staff is an **open client question (OQ-15)**; the current levels are documented assumptions (V8-Q1, V8-Q2, `docs/08_V8_Gap_Analysis_and_Status.md` §7). |
| Next.js app | Level-wise matrix per module (`src/lib/access-config.ts`, MD-editable in Settings → Roles & Access, table `role_access`), enforced in pages (layout redirect), write actions and the export route. Hard ceilings: staff can never get money or contract modules; MD always full. |
| ERP / CRM API (Express) | Fixed permission lists (`server/src/lib/roles.ts`): finance, contracts, refund decision, task assignment, admin-only deletes — enforced per route. **Gap:** the MD's Roles & Access matrix was ignored, so a module the MD closed or made view-only in Next.js stayed open in the ERP. |
| CRM | `md` and `nitija` are CRM administrators; `staff` is refused at sign-in (403). Unchanged and intended (CRM is marketing). |
| Dashboards | Next.js: one dashboard for all roles; money widgets hidden for staff. ERP: role-aware (money tiles only with `erp.finance`, contracts only with `erp.contracts.view`, "my tasks"). |
| **Leak found** | Next.js dashboard "Recent activity", Reports → Audit log and the **audit-log export** showed **every** activity row to Operations Staff, including finance amounts, allocations, domestic fee agreements/payments, placement fees, contract titles, task assignments and user-account changes. |
| **Leak found** | Audit rows of finance exports (report name + row count) were visible to staff. |

## 2. Final three-role matrix (standard levels; the MD can lower any cell except his own)

Levels: **Full** = view + add/edit + delete · **Edit** = view + add/edit · **View** · **None** (menu hidden, page redirected, API 403).

| Module | MD | Admin Manager | Operations Staff | Notes |
|---|---|---|---|---|
| Client CRM (companies) | Full | Full | Edit | |
| Visits & follow-ups | Full | Full | Edit | |
| Demand Letters (V4) | Full | Full | Edit | archive / delete: MD + Nitija |
| Manpower Orders | Full | Full | Edit | commercial terms hidden from staff |
| Overseas Agencies | Full | Full | Edit | |
| Candidates, visa, deployment, documents | Full | Full | Edit | delete: MD + Nitija |
| Interviews | Full | Full | Edit | travel cost / expenses hidden from staff |
| Tickets & arrivals (V4) | Full | Full | Edit | delete travel record: MD + Nitija |
| Warranty / Replacement (V4) | Full | Full | Edit | archive / delete: MD + Nitija |
| Domestic Workers (V4) | Full | Full | Edit | fee and balances hidden from staff |
| Sponsor payments & refunds | Full | Full | **None** (ceiling) | refund approve / reject: **MD only** |
| Corporate Placements (V4) | Full | Full | Edit | |
| Placement fees | Full | Full | **None** (ceiling) | |
| Service Fees (V4) | Full | Full | **None** (ceiling) | |
| Contracts (V4) | Full | Full | **None** (ceiling) | V8-Q1 assumption |
| Private Finance (receipts, expenses, deposits, allocations) | Full | Full | **None** (ceiling) | allocation approval: **MD only** |
| Tasks (V4) | Full | Full | Edit | assign / delete: MD + Nitija; staff see and complete their own |
| Credentials register | Full | Full | Edit | existing assumption — see §8 |
| Excel import / CV intake | Full | Full | Edit | |
| Reports & exports | Full | Full | View | financial reports and exports refused for staff |
| Users, Roles & Access | Full | CRM / ERP team accounts only | None | Roles & Access and Next.js users: MD only |
| Workspace switch, backup, reset | Yes | Yes | No | |
| Marketing CRM website | Admin | Admin | Refused | |

## 3. Dashboards

| Role | Next.js dashboard | ERP dashboard |
|---|---|---|
| Managing Director | Opens on **Management Overview**: tasks, contracts expiring, joined this month, warranty, domestic, vacancies, orders, flights; finance block (cash, QIIB, receivables, unallocated deposits, placement / service fees outstanding, pending refunds and allocations — each card opens the module). "My work" panel. | All tiles incl. money and contracts; recent activity unfiltered. |
| Admin Manager | Opens on **Overseas Labour** (operational); Management Overview incl. finance one tab away. "My work". | Same as MD (money, contracts, service fees). |
| Operations Staff | Opens on **Overseas Labour**: pipeline, open orders, visa, ready to fly, pending operational actions. "My work" (own tasks). Overview without finance and without the contracts card. | Operational tiles, own tasks; no money, no contracts, no service fees. |

All roles: every card, tab, button and pending action is shown only if the role may open its module; activity feeds show only rows
about modules the role may open (§5).

## 4. Navigation

* Next.js sidebar: already filtered by the matrix (unchanged).
* ERP menu: every item now carries its matrix module (`apps/erp/src/main.jsx`); `AppShell` hides items of closed modules and empty
  section headings, and a typed URL of a closed module shows a **No access** notice instead of the page (`apps/shared/layout.jsx`).
  Items already gated by API permission (`erp.finance`, `erp.contracts.view`, `erp.users.manage`) keep that gate.
* **View-only modules (uncommitted review change):** when the MD sets a module to *View only* for a role, the ERP shows a
  "View only" banner on that module's pages and disables every button there except those marked safe (export, download, open
  file, show/hide, close/cancel a dialog). Deny-by-default: a button that was not marked safe only becomes unavailable. Inline
  selects and checkboxes are not disabled; the API refuses them (403 with a clear message). (`apps/shared/ui.jsx`,
  `apps/shared/layout.jsx`, 76 `safe` marks in `apps/erp/src`.)
* CRM menu: Companies (→ Client CRM), Company visits and Follow-ups (→ Visits & Follow-ups) carry their module, with the same
  hiding, "No access" and "View only" behaviour as the ERP (staff still cannot sign in). ERP "Client visits" → Visits.
* Next.js View only: besides the action areas, every mutation control (class `mut`: add / edit, delete, stage, undo, advance,
  approve / reject, upload, archive, task toggle, CV status, CV upload, import, clear finance) is hidden (`src/app/globals.css`).

## 5. API / server changes

| Change | Where |
|---|---|
| ERP API applies the MD's Roles & Access matrix to `md` / `nitija` / `staff`: reading needs View, any change needs Edit; money sub-routes of Domestic and Corporate use their own money module. Only restricts — every existing route check still runs. | `server/src/lib/moduleAccess.ts`, `server/src/routes/erp/index.ts` |
| Signed-in user (login, refresh, `/auth/me`) carries `access` (the matrix) for the three roles | `server/src/routes/auth.ts` |
| One shared rule for activity feeds (`activityVisible`): module closed → hidden; finance / refunds / service fees / contracts / task assignments / access & user changes hidden from staff; amounts in otherwise open modules hidden; exports of money reports hidden | `src/lib/access-config.ts` |
| Applied to: Next.js dashboard, Reports → Audit log, `/api/export` Audit Log, ERP dashboard recent activity | `src/app/(app)/page.tsx`, `src/app/(app)/reports/page.tsx`, `src/app/api/export/route.ts`, `server/src/routes/erp/dashboard.ts` |
| Role-based Next.js dashboard (default tab, eyebrow, My work, module-filtered tabs / cards / buttons / pending actions) | `src/app/(app)/page.tsx`, `src/lib/repo/dashboard-v8.ts` (`myWork`) |

| File download (`/api/erp/files/:id`, `/api/crm/files/:id`): for md / nitija / staff a file is refused when every record of that app it is attached to belongs to a module closed for the role (View only may open files) | `server/src/services/fileAccess.ts`, `server/src/routes/common.ts` |
| CRM companies → `clients`, CRM visits and follow-ups → `visits`, ERP `/leads/client-visits` → `visits` (restrict-only; MD and Nitija start at Full, so nothing changes until the MD lowers a level) | `server/src/routes/crm/index.ts`, `server/src/routes/erp/index.ts` |
| Next.js sign-in: 5 wrong passwords → 15-minute lock (same `failedLogins` / `lockedUntil` columns as ERP / CRM, so one lock holds in all three apps); 20 attempts per IP per 15 minutes (in-memory, per server instance); placeholder accounts refused at sign-in and on every request | `src/app/login/actions.ts`, `src/lib/auth/login-guard.ts`, `src/lib/auth/verify.ts` |
| Password change / reset / deactivation in Next.js ends the user's ERP / CRM refresh sessions; ERP / CRM access tokens carry a password version checked on every request, so a password change in any app ends old access tokens at once (the device that changed it refreshes and stays signed in) | `src/lib/repo/mutations-3.ts`, `server/src/services/tokens.ts`, `server/src/lib/auth.ts` |

**Database changes: none.** No migration; `role_access` already existed.

## 6. Automated tests

| Suite | Result |
|---|---|
| `tests/access.test.ts` (unit, + 8 new activity-feed rules) | 14 / 14 pass; whole unit suite 81 / 81 pass |
| `server/test/role-matrix.test.ts` (new, real `_test` database): sign-in per role, CRM refuses staff, `access` in session, operational modules open for all, money/contract modules 403 for staff and 200 for MD/Nitija, no finance on staff ERP dashboard, View-only refuses changes, None closes reading, Nitija restricted too, ceiling cannot be lifted, MD cannot be restricted, ERP-only roles unaffected, reset restores | 21 / 21 pass (11 committed + 10 new: CRM matrix, file download incl. direct file IDs, ERP client visits, session revocation); `server/test/realtime.test.ts` 6 / 6 (3 new: live connections end on password change / deactivation) |
| `tests/login-guard.test.ts` (new) | 3 / 3 pass |
| Full API suite | 21 files, 343 / 343 pass; root unit suite 84 / 84 |
| Typecheck, ESLint (changed files), ERP + CRM production builds | pass |
| `npm run test:db` / `test:v8` | **not run** — they reset the demo workspace of the local database, which would remove the four retained UI-V4 demo records |

## 7. End-to-end checks against the running local servers

Three temporary accounts (`rt-md@`, `rt-nitija@`, `rt-staff@lgm.local`, local dev database only, now **deactivated**) were signed in
through the real login of Next.js, ERP and CRM by a script: **120 / 120 checks pass** — role eyebrow and My work panel; MD lands on
the overview with finance; staff: overview without finance or contracts card, no money rows in recent activity, `/finance`,
`/contracts`, `/service-fees`, `/domestic/payments`, `/corporate/fees` redirected with "no access", finance export 403, audit-log
export without finance / contracts / users / tasks rows (18 of 42 rows remain), ERP money and contract endpoints 403, CRM sign-in
403; MD and Nitija open every module and export. Browser: all three sites load, signed-out typed URLs go to sign-in.

**Not done:** signed-in visual browser testing (screens, menus, responsive layout) of the three accounts — needs a person to sign
in, see the report.

## 8. Status

| Status | Items |
|---|---|
| Fully implemented and tested | API enforcement of the matrix for the 3 roles (ERP and, since the final review, CRM companies / visits / follow-ups and ERP client visits); file downloads and direct file IDs; Next.js sign-in lockout and rate limit (unit + one local browser check); session end on password change across the three apps; activity-feed / audit-log / export filtering; role-based Next.js dashboard; ERP dashboard activity filter; staff refused by CRM; money and contract restrictions (API, pages, exports) |
| Implemented, not fully tested | ERP menu hiding and the "No access" screen for typed URLs (built and compiled; not seen signed-in in a browser); responsive layout of the new dashboard panel |
| UI-only / incomplete | View-only screens (ERP / CRM banner + disabled buttons, Next.js hidden controls) are built but not seen signed-in. ERP Marketing leads / Client visits have no matrix module (staff may convert leads, as before). Reports other than finance are not filtered when the MD closes a non-money module for a role. |
| Blocked by a client decision | Whole Nitija-vs-staff split (OQ-15); contracts MD + Nitija only (V8-Q1); refunds MD-only decision (V8-Q2); **staff access to the Credentials register (portal logins)** — currently Edit by assumption, the client should confirm; "assigned orders / candidates" for staff — orders and candidates have no assignee field, so staff see all operational work and only tasks are personal; MD dashboard "marketing executive performance" lives in the CRM (Performance page), not the Next.js dashboard; A1/A2 items stay on hold |

## 9. Where each permission comes from (review 2026-12-11)

The existing matrix mixes client requirements with implementation choices. Only the first row is client-confirmed.

| Source | Permissions |
|---|---|
| **Client document — explicit** | V6 prototype (`ERP_Analysis_And_Documentation/source_copies/V6`): the three roles exist (as a *demonstration* selector); Finance hidden from staff and staff may not import finance; production needs server-side MD/Nitija-only finance permissions; every manual advance allocation needs **MD approval**. V8 developer package (known only through `docs/08` §5 — the original V8 file is not in the repository): **only MD + Nitija see or handle finance, fees, commission, costing, balances and exports**. V8.7 `DEVELOPER_REQUIREMENTS.md`: "role-based permissions, audit logs" — no per-role detail. |
| **Inherited from the CRM / ERP (V4) implementation** | Nitija as CRM administrator; CRM refuses staff; `erp.finance` also for `rec_admin` (conflicts with V8 "MD + Nitija only" — client questions G1 / K1); admin-only deletes and archives (`erp.admin`); task assignment for md / nitija / rec_admin. |
| **Developer assumption (needs client confirmation)** | Contracts MD + Nitija only (V8-Q1); refund decision MD only (V8-Q2); staff *Edit* on all operational modules; staff no delete; staff *Edit* on the Credentials register; staff *View* on non-financial reports; tasks: staff see only their own (V8-Q6); Nitija equal to MD everywhere except Roles & Access and Next.js users; the whole Nitija-vs-staff split (OQ-15). |

## 10. CRM and cross-app authentication (final security review, 2026-12-11)

**CRM and the matrix — implemented.** CRM companies and visits are the same `clients` / `visits` tables as the Next.js "Client
CRM" and "Visits & Follow-ups" modules, so the CRM now applies the same restrict-only check. No baseline permission is removed:
MD and Nitija start at Full on both modules, staff remain refused by the CRM, and the CRM-only roles (`mkt_*`) have no matrix.
Only a level the MD lowers in Roles & Access now also holds in the CRM.

**Authentication — implemented.**
1. Next.js sign-in: account lockout and a per-IP rate limit, matching the ERP / CRM rules (see §5).
2. Sessions end on a password change everywhere: Next.js cookies and ERP / CRM access tokens carry a password version;
   Next.js password change, MD reset and deactivation also revoke ERP / CRM refresh sessions.
3. Deactivation: re-checked on every request in all three apps.

**Live-update connections — fixed in the pre-commit review.** A Socket.IO connection is now accepted only if the account is active,
not a placeholder, has the token's role and the token's password version (`server/src/services/sockets.ts`). Open connections are
re-checked every 60 seconds and at once after a password change / reset, deactivation or role change made through the ERP / CRM
API; changes made in Next.js are picked up within 60 seconds. Sockets accept no client actions; they only carry record ids and
the user's own notifications.

### Gaps that remain (documented, not changed — each needs a decision; none is a new client permission)

A level the MD **lowers** in Roles & Access is not applied to these paths. Operations Staff are not affected for money (hard
ceiling: the role permissions below exclude staff); the gap is for the Admin Manager, and for staff only where noted.

| # | Path | Exact data | Governed today by | Checked |
|---|---|---|---|---|
| G1 | `GET /api/export?report=Private Finance` / `Receipts Ledger` / `Agency Deposits` / `Domestic Balances` / `Domestic Collections` / `Refund Claims` / `Placement Fees` / `Service Charges` (Reports page and the per-module "Export" buttons) | full money reports | role permission `finance.export` (md, nitija) | Browser, Nitija with Finance = No access: 3 exports returned rows |
| G2 | `GET /api/export?report=Contract Expiry` | contract titles and dates | role permission `contracts.view` | code |
| G3 | `GET /api/export` non-money reports (e.g. "Demand & Sales Visits", "Candidate List") | per-client visit / follow-up counts, candidate lists | `reports` module only | Browser, Nitija with Visits = No access: 6 rows returned. Affects staff too |
| G4 | `GET /api/backup` (Settings → workspace JSON) | every record of the workspace incl. finance and contracts | role permission `data.backup` (md, nitija) | code |
| G5 | ERP `GET /api/erp/dashboard` field `finance` (month paid out / received) | two monthly totals | `erp.finance` | Browser, Nitija with Finance = No access: line shown |
| G6 | Money fields inside operational modules: Next.js domestic balance / fee agreement (`/domestic`), refund claims (`/domestic/warranty`), placement fee buttons (`/corporate/candidates`), money lookups (`lookups-v8.ts`), dashboard money (`dashboard-v8.ts`); ERP `corporate.ts` (placement fees in vacancy / placement responses), `domestic.ts` (account, payments, refunds in case responses and summary), `interviews.ts` (`travelCost`, `otherExpenses`), `candidates.ts` / `orders.ts` / `leads.ts` (order commercial terms, `revenueTrigger`) | amounts | role permission `finance.view` / `erp.finance` | code |
| G7 | ERP `POST /api/erp/leads/:id/convert` and `/retry` | **creates orders** and sets the company to Active | `lead.convert` (nitija, staff, rec_*) | code — a staff / Nitija level of Orders lowered to View only does not stop order creation here |
| G8 | CRM `GET /api/crm/insights/dashboard` and `/performance` | today's visits with company names, visits in progress, follow-up counts, recent CRM activity text, per-executive counts | `crm.access` | Browser: dashboard counts and Check-in buttons shown with Visits = No access (the buttons lead to "No access"; the API refuses) |
| G9 | CRM leads (`/api/crm/leads`), ERP marketing leads (`/api/erp/leads` list / detail), CRM attendance (`/api/crm/attendance`) | leads and requirements; office attendance | role permissions only; **no matrix module exists** | code — not a bypass of an existing setting, an uncovered area |

**Smallest safe solution (proposed, not implemented):** apply the existing modules, restrict-only, at these paths — G1 report →
its money module (Private Finance / Receipts Ledger / Agency Deposits → `finance`; Domestic Balances / Collections / Refund Claims
→ `domestic_payments`; Placement Fees → `corporate_fees`; Service Charges → `service_fees`); G2 → `contracts`; G3 → the module of
the report's data; G5 → `finance`; G7 → Edit on `orders`; G8 → `visits` for the visit parts. At standard levels nothing changes.
G4 (backup is a whole-workspace export by design), G6 (which module governs an embedded amount) and G9 (whether leads / attendance
get a module) need a client decision.

**Other limitations:** the Next.js rate limit is per server instance; Next.js view-only hides controls by page module, so a control
of another module on that page (e.g. "Fee agreement" on Domestic) is hidden too; a file attached to both an open and a closed
module stays downloadable; CRM visit check-out updates the company's status as part of the visit even when Client CRM is View only.

## 11. Client decisions still open (kept separate; nothing above decides them)

| # | Decision | Current behaviour (assumption until confirmed) |
|---|---|---|
| 1 | Nitija versus Staff permissions (OQ-15) | Nitija = Full everywhere except Roles & Access / Next.js users; Staff = Edit on operational modules, no delete |
| 2 | Contracts access (V8-Q1) | MD + Nitija only |
| 3 | Refund approval authority (V8-Q2) | MD only |
| 4 | Credentials register access | Staff Edit |
| 5 | `rec_admin` finance visibility (G1 / K1) | `rec_admin` has `erp.finance` (conflicts with V8 "MD + Nitija only") |
| 6 | Orders / candidates assignment | No assignee field; staff see all operational work, only tasks are personal |
| 7 | A1 / A2 finance rules | On hold; totals, dashboards and Clear Workspace policy unchanged |
| 8 | Whether a lowered level should also apply to exports, backup, embedded money fields, lead conversion and the CRM dashboard (G1–G9 in §10) | Not applied |
| 9 | Whether CRM / ERP leads and CRM attendance get a Roles & Access module | No module |
