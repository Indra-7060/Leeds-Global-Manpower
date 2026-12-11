# Final test execution report — 2026-12-11

**Environment**
- Code:
  - branch `development`: HEAD `010fb34` plus the G1–G9 changes and this round's fixes (B1–B5), all since committed together as
    `adf861b` (not pushed);
  - re-run on the committed `adf861b`: API 361 / 361, unit 94 / 94, typechecks, lint, Prisma validate / status / diff all
    unchanged (§9), plus a Next.js production build from a clean checkout (43 pages; see §9).
- Servers, all local:
  - Next.js on :3000;
  - Express API on :4000;
  - ERP (Vite) on :5174;
  - CRM (Vite) on :5173;
  - MySQL 8.4 on :3307.
- Data: the **demo** workspace only.
- Accounts:
  - temporary `rt-md`, `rt-nitija`, `rt-staff`, `rt-mkt-admin` and a temporary executive `rt-mkt-exec` (user 45, no executive slot);
  - the original `md@` / `nitija@` / `staff@` accounts were not used or changed.
- Never touched: production site, production database, Vercel settings.
- Automated API tests use a separate `*_test` database; the test harness refuses any other name.

**Result legend:** PASS = exercised and correct · FIXED = bug found, fixed, retested · API = verified by automated API tests, not clicked in the browser this round · NOT TESTED · BLOCKED.

## 1. Automated tests

| Suite / check | Baseline (start of round) | Final | Notes |
|---|---|---|---|
| API (vitest, `server/`, real MySQL `*_test`) | 359 / 359, 23 files | **361 / 361**, 23 files | +1 tickets date order (B4), +1 lead title (B5) |
| Unit (vitest, root) | 88 / 88, 10 files | **94 / 94**, 11 files | +6 `tests/api-client.test.ts` (B3) |
| Live role matrix (`role-e2e`, running servers) | 120 / 120 | **120 / 120** | Next.js + ERP API + CRM API, three roles |
| Live permission-gap run (`gap-e2e`, standard levels) | baseline JSON | identical except `crmVisitsToday` 0 → 1 (the test visit) | |
| Live file-access checks (`live-files`) | — | **9 / 9** | no token, other app, other workspace, executive vs admin |
| `tsc` server / root | 0 / 0 | 0 / 0 | |
| ESLint | 0 | 0 | |
| ERP / CRM Vite builds | OK | OK | built to a scratch folder (no repo output) |
| `prisma validate` / `migrate status` / `migrate diff` | OK / up to date / — | OK / up to date / **No difference detected** | |
| Not run (destructive by design) | `test:db`, `test:v8` | — | Rule 6 |


## 2. Regression of G1 / G2 / G3 / G5 / G7 / G8 (not re-implemented)
- Covered by `server/test/permission-gaps.test.ts`, `remediation.test.ts` and `role-matrix.test.ts` (all green).
- Also covered by the live `role-e2e` (120 / 120) and `gap-e2e` runs (unchanged from the G-round baseline).

**PASS.**

## 3. CRM (browser, temporary executive and Marketing Admin)

| Area | Checks | Result |
|---|---|---|
| Sign-in | wrong password → "Incorrect username/e-mail or password"; executive sees 7 menu items, no Team, no workspace switch; executive refused by ERP (403) and by Next.js login; `/team` by URL → "No access" | PASS |
| Sign-out / session | sign-out, then refresh → 401; temporary server busy (429) no longer signs out | PASS / **FIXED B3** |
| Session expiry, password change, revocation, lockout | API (`security-fixes`, `remediation`, `login-guard` tests). Not clicked, to avoid locking shared accounts | API |
| Office attendance | check-in 09:52 (Qatar), button becomes Check out; check-out → "Day complete", no second check-in; admin correction needs a reason → 17:30, hours 7.63, stored | PASS |
| Team cards | Marketing Admin sees executives #1–#5 + placeholders #6–#10 (+ the temporary executive as an 11th card until cleanup) | PASS |
| Company visit | check-in with a new company; visiting card PNG 201; disguised `fake.png` refused; check-out report with contact, designation, mobile, outcome, notes; 8 follow-up options + "No follow-up needed" | PASS |
| Visit validation | reversed times refused; future date refused; missing outcome / follow-up flagged; duplicate company name (other case) refused | PASS |
| Visit report edit | quantity corrected, saved, persisted, no duplicate follow-up; **lead title kept the old quantity** | **FIXED B5** (retest: API regression test; not re-clicked in the browser, because no lead still with marketing was left to edit) |
| Follow-ups | custom reschedule stored in Qatar time; reminder raised once by the server job (about 20 s after due), bell updated live without reload, dashboard "Follow-ups today 1"; mark done with outcome + "after 4 months" → next follow-up created; cancel **now asks for a reason**, blank refused, reason stored | PASS / **FIXED B1** |
| Leads | search; detail with transfer history; send to recruitment → "With recruitment", edit / delete removed | PASS |
| CRM → ERP conversion | LD-1001 visible in ERP; convert without source country refused; with Nepal → ORD-1006 "From lead LD-1001", 10 × Mason; history recorded | PASS |
| Dashboards / reports | executive performance shows own figures only; team view for admin (days, hours, visits, F/U done, leads) | PASS |
| Companies | list + detail with contact, visits, follow-ups, leads, files | PASS |

## 4. ERP (browser, temporary Admin Manager `rt-nitija`)

| Module | Checks | Result |
|---|---|---|
| Companies & orders | order created by conversion; detail with lead link | PASS |
| CV intake | manual entry without file; `.eml` with PDF attachment (201, queued); duplicate passport refused (409, names the candidate) | PASS (`.mbox`: unit-tested) |
| Candidates / documents | candidate created; passport uploaded twice → v2 current, "Show 1 older", expiry kept | PASS |
| Nine-step tracker | steps 1–5 Done → "Visa Printed"; stage history; persisted; later step with earlier open accepted (decision #16) | PASS (by design) |
| **Tasks** | empty submit → "Please correct the highlighted fields"; created with owner, due date, link to ORD-1006; Done → Reopen | PASS |
| **Demand letters** | client → order cascade; DL-1005 created; status → Under Review (history); archive needs a reason, locks the record; restore | PASS |
| **Warranty** | expiry before start refused; WR-103 created for a household client; workflow next step → Under Review | PASS |
| **Contracts** | CT-1005 created; expiry alert computed ("Within 30 days, 25 days left"); file version v1 uploaded (encrypted, checksum note) | PASS |
| **Tickets / arrivals** | travel record created for NP-1041 | PASS |
| Tickets: arrival date | arrival before flight date was accepted | **FIXED B4**: browser retest after API restart, editing 19 Dec against flight 20 Dec shows the field error "Arrival date cannot be before the flight / departure date."; 21 Dec saves |
| **Service fees** | negative charge refused; agreement created; history; estimate 0 until the trigger stage | PASS |
| **Domestic** | required fields flagged; handover before arrival refused; DW-005 created; next step → Worker Profiles | PASS |
| **Corporate** | form keeps Save disabled until the required fields are filled; create / edit / fees | PASS (form) / API (records) |
| Agency orders & payments | AO-1001 total 2 × 1,000 + 100 = QAR 2,100; overpayment refused ("more than the balance"); payment 1,000 → partly paid; cancel needs a reason, row kept and marked cancelled, balance back to 2,100 | PASS |
| Monthly tracker | 12 months, totals | PASS |
| Agencies & visa quotas, interviews, CV submissions | pages load at every width (§7); records: API tests | API |
| Exports | CSV buttons present; export permission matrix in `gap-e2e` (43 exports 200 for Nitija) | PASS (API / live) |
| Audit | history panels on each V4 record; `ActivityLog` rows written for every action | PASS |
| Retained demo records DL-1004, DW-004, CT-1004, TK-1004 | viewed only, never edited | PASS |

## 5. Role and security matrix
- **MD / Admin Manager / Staff:** `role-e2e` 120 / 120 covers menus, money visibility and direct API calls on all three apps.
- **Staff:**
  - CRM sign-in refused (403);
  - ERP money endpoints refused.
- **Marketing Executive:**
  - own data only;
  - no Team;
  - ERP and Next.js refused;
  - another person's candidate passport through the CRM refused (403).
- **Marketing Admin:**
  - Team, corrections, performance team view;
  - can open executives' visiting cards.
- **Files:**
  - no token → 401;
  - other workspace → 404;
  - other app → 403.
- **Not weakened:** no permission, limit or check was relaxed to make testing easier.

## 6. Client decisions
See `CLIENT_DECISIONS_REQUIRED.md` (26 items; 2 block production: hosting #20, executive identities #19).

## 7. Responsive checks
- ERP: 37 routes per width; CRM: 14 routes per width.
- Method: each page loaded in a hidden frame at the given width, then checked for horizontal overflow, failed load, error text and redirect.

| Width | ERP (37 routes) | CRM (14 routes) |
|---|---|---|
| 375 | 116 px overflow on every page → **FIXED B2** → 0 overflow, 0 errors | 0 overflow, 0 errors |
| 390 | 0 / 0 | 0 / 0 |
| 768 | 0 / 0 | 0 / 0 |
| 1024 | 0 / 0 | 0 / 0 |
| 1366 | 0 / 0 | 0 / 0 |
| 1920 | 0 / 0 | 0 / 0 |

CRM `/team` correctly shows "No access" for the executive at every width (expected, not an error).

## 8. Performance and data integrity
- **Performance:**
  - production builds: ERP JS 660 kB (180 kB gzip), CRM JS 413 kB (124 kB gzip);
  - pages typically rendered within 1–2 s locally, with hundreds of demo candidates;
  - no paging or loading problems seen.
- **Rate limit:** 600 API requests / min per client IP. A heavy page sweep hit it once (that is how B3 was found); see decision #23.
- **Integrity:**
  - duplicate passport, duplicate company, overpayment, negative fee and reversed date pairs (now including tickets) are refused by the server, not just by the form;
  - cancelled money is kept and excluded from balances;
  - the reminder was raised exactly once;
  - the conversion is linked both ways (lead ↔ order).

## 9. Final full re-run (after all fixes, API restarted)

| Check | Result |
|---|---|
| API vitest | **361 / 361**, 23 files |
| Unit vitest | **94 / 94**, 11 files |
| tsc server / root | 0 / 0 |
| ESLint | 0 |
| Vite builds ERP / CRM | OK |
| Prisma validate / status / diff | OK / up to date / no difference |
| Next.js production build (clean checkout of `adf861b`, `npm ci`, `npm run build`) | OK, 43 pages. The build needs `DATABASE_URL` to be **set** (unchanged from `main`; Vercel Production provides it) but does not connect: it was run with a dummy, unreachable address |

## 10. Cleanup (demo workspace, test-created records only)

The cleanup ran as a script with safety checks:
- explicit ids;
- each row must exist, be in `demo` and have been created on 2026-12-11;
- the protected V4 records were refused.

A dry run went first, then the apply. Everything was in one transaction.

**Removed:**
- company RT Test Trading WLL and its contact, visit, 3 follow-ups and visiting card;
- lead LD-1001 with its requirement, conversion and 3 transfer events;
- order ORD-1006;
- candidate NP-1041 with its tracker, 3 stage rows, 3 documents and travel record;
- 2 CV intake items;
- DL-1005, WR-103, DW-005, CT-1005 (+ file version), TK-1005, the service-fee agreement, AO-1001 + its cancelled payment;
- 14 notifications;
- 1 attendance row;
- 4 file records + 5 stored files on disk.

**Code counters** were set back to their values before the test (ORD 1006, NP 1041, DL 1005, WR 103, DW 5, CT 1005, TK 1005, LD 1001, AO 1001).

**Kept:**
- the audit log rows (the history of what was done);
- the temporary accounts `rt-md`, `rt-nitija`, `rt-staff`, `rt-mkt-admin`, which are **inactive** with all sessions ended.

The temporary executive created for this round (`rt-mkt-exec`) was deleted, so the team panel shows 10 cards again (5 executives + 5 placeholders). Its 19 audit rows were kept, without a user link.

**Verified after cleanup:**
- DL-1004, DW-004, CT-1004, TK-1004 present in `demo`;
- `md@`, `nitija@`, `staff@` active, 0 failed logins, not locked;
- `role_access` rows 0.

The local sign-in helper was stopped.
