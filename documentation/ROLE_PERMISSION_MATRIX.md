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
* CRM menu: unchanged (staff cannot sign in).

## 5. API / server changes

| Change | Where |
|---|---|
| ERP API applies the MD's Roles & Access matrix to `md` / `nitija` / `staff`: reading needs View, any change needs Edit; money sub-routes of Domestic and Corporate use their own money module. Only restricts — every existing route check still runs. | `server/src/lib/moduleAccess.ts`, `server/src/routes/erp/index.ts` |
| Signed-in user (login, refresh, `/auth/me`) carries `access` (the matrix) for the three roles | `server/src/routes/auth.ts` |
| One shared rule for activity feeds (`activityVisible`): module closed → hidden; finance / refunds / service fees / contracts / task assignments / access & user changes hidden from staff; amounts in otherwise open modules hidden; exports of money reports hidden | `src/lib/access-config.ts` |
| Applied to: Next.js dashboard, Reports → Audit log, `/api/export` Audit Log, ERP dashboard recent activity | `src/app/(app)/page.tsx`, `src/app/(app)/reports/page.tsx`, `src/app/api/export/route.ts`, `server/src/routes/erp/dashboard.ts` |
| Role-based Next.js dashboard (default tab, eyebrow, My work, module-filtered tabs / cards / buttons / pending actions) | `src/app/(app)/page.tsx`, `src/lib/repo/dashboard-v8.ts` (`myWork`) |

**Database changes: none.** No migration; `role_access` already existed.

## 6. Automated tests

| Suite | Result |
|---|---|
| `tests/access.test.ts` (unit, + 8 new activity-feed rules) | 14 / 14 pass; whole unit suite 81 / 81 pass |
| `server/test/role-matrix.test.ts` (new, real `_test` database): sign-in per role, CRM refuses staff, `access` in session, operational modules open for all, money/contract modules 403 for staff and 200 for MD/Nitija, no finance on staff ERP dashboard, View-only refuses changes, None closes reading, Nitija restricted too, ceiling cannot be lifted, MD cannot be restricted, ERP-only roles unaffected, reset restores | 11 / 11 pass |
| Full API suite | 21 files, 330 / 330 pass |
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
| Fully implemented and tested | API enforcement of the matrix for the 3 roles; activity-feed / audit-log / export filtering; role-based Next.js dashboard; ERP dashboard activity filter; staff refused by CRM; money and contract restrictions (API, pages, exports) |
| Implemented, not fully tested | ERP menu hiding and the "No access" screen for typed URLs (built and compiled; not seen signed-in in a browser); responsive layout of the new dashboard panel |
| UI-only / incomplete | ERP pages do not hide add/edit buttons when the MD sets a module to View only — the API refuses the change with a clear message. CRM is not mapped to the matrix (MD and Nitija are full CRM administrators; staff are refused). ERP Marketing leads / Client visits have no matrix module (staff may convert leads, as before). Reports other than finance are not filtered when the MD closes a non-money module for a role. |
| Blocked by a client decision | Whole Nitija-vs-staff split (OQ-15); contracts MD + Nitija only (V8-Q1); refunds MD-only decision (V8-Q2); **staff access to the Credentials register (portal logins)** — currently Edit by assumption, the client should confirm; "assigned orders / candidates" for staff — orders and candidates have no assignee field, so staff see all operational work and only tasks are personal; MD dashboard "marketing executive performance" lives in the CRM (Performance page), not the Next.js dashboard; A1/A2 items stay on hold |
