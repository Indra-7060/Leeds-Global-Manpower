# Final Client Requirements Audit and Pre-Release Review

Leeds Global Manpower: Marketing CRM, Recruitment ERP (Express API with Vite apps) and the existing Next.js ERP

| | |
|---|---|
| Audit date | 10 December 2026 |
| Repository | `Leeds-Global-Manpower`, branch `development` |
| Commit audited | `482ac24` (11 commits ahead of `origin/main` `a8a7b18`) |
| Working tree at start | Clean. This report is the only new file, and it is not committed. |
| GitHub | Only `main` (`a8a7b18`) exists on GitHub; `development` has never been pushed. |
| Production | Not accessed. No production database, environment variable or Vercel setting was read or changed. |
| Code changes during the audit | None. The audit fixed nothing; every defect below is documented, not fixed. |

## How the audit was done

**Requirement sources.** The audit used these documents as the requirements:
- `docs/02`, `docs/05`–`docs/08`
- `ERP_Analysis_And_Documentation/*`
- `documentation/V4_MODULE_MIGRATION_PLAN.md`, `REQUIREMENT_COMPLETION_MATRIX.md`, `PROJECT_AUDIT.md`, `PROGRESS_REPORT.md`
- the original V4 workflow file
- the summary of the FINAL MASTER EXECUTION PROMPT

`PROGRESS_REPORT.md` was treated as claims to check, not as evidence.

**Code review.** Four independent reviewers read the code without seeing the progress report's conclusions. Each covered one area:
- the CRM and CRM→ERP flow
- modules 1–4
- modules 5–8 plus the existing ERP workflow
- security, database and deployment

They did not touch the database or change any file. I (the coordinator) re-checked every High finding and most Medium findings against the source myself; each one notes whether it was confirmed.

**Tests.** I ran the automated tests, typechecks, lint and production builds myself (see section H). Two Next.js database scripts were not run, because they reset the demo workspace and would delete the four UI-V4 records.

**Browser checks.** I signed in to the local CRM and ERP (local database only) with four temporary accounts: MD, recruitment team, marketing admin and marketing executive. I only viewed pages, opened one form and cancelled it, and made read-only API calls; no business record was created or changed. The accounts were deleted afterwards.

**Records left untouched.**
- The four UI-V4 demo records (DL-1004, DW-004, CT-1004, TK-1004) were checked before and after the audit and are still there.
- No other test data was deleted.

**Status values used:** PASS = traced through the code and tested or seen working. PARTIAL = works but incomplete. FAIL = missing or broken. BLOCKED = waiting for a client decision or credentials. NOT VERIFIED = not enough evidence.

---

## A. Executive summary

**Overall status.** All the planned development work is built and runs locally:
- the Marketing CRM
- the Recruitment ERP website, including all eight mandatory V4 modules
- CRM→ERP lead conversion
- document versioning and encryption shared with Next.js
- the security-review fixes

The evidence:
- 369 automated tests pass (295 server and 74 Next.js), with 0 failures and 0 skipped.
- Both typechecks are clean, and all three production builds succeed.
- Every one of the 24 ERP pages and every CRM page checked loaded with real data and no errors.

**Does the implementation match the client requirements?** Largely yes, but not 100%.

- **Defects to fix in code before release.**
  - 3 High defects. Two come from running two applications on one database: Next.js does not know the ERP's new delete guards or its cancelled/archived states. The third is that the API's settings do not enforce the shared encryption key and file storage.
  - About 12 Medium defects, for example:
    - editing a visit report silently changes follow-ups;
    - a newly filled executive slot cannot sign in;
    - Tasks has no CSV export;
    - contract-type documents on domestic cases and placements can be opened by the whole team.
- **Gaps against the original V4 workflow.**
  - Some V4 reminders were not ported.
  - The ERP's candidate stage rules differ from the Next.js rules.
  - Old V4 domestic and corporate data is not imported.
- **Client decisions outstanding.** About 40 open questions remain, including A1/A2 (still on hold). The affected features are built only up to the confirmed rules; nothing was invented for them.

**Ready for manager review?** Yes. Everything is in this report: what works, what is broken (with file and line), and what is waiting for the client.

**Technically ready for deployment?** No. Before release:
- the High defects must be fixed;
- the Express API and the two Vite websites have no production host yet;
- production database migrations have not been run;
- it has not been confirmed that Vercel preview builds of this branch cannot use the production database.

**A1/A2 finance policies are untouched.**
- No Next.js file has changed since Finance Step 1 (`2c07413`).
- Cancelled-entry totals, reports and exports, hard-delete, Clear All Finance and Clear Workspace behave exactly as before.

**Correction to my previous review report.** It said both lint warnings were in `LeadDetail.jsx`. One is actually in `apps/crm/src/pages/VisitDetail.jsx:56` (see H).

---

## B. Requirement-by-requirement audit

| # | Requirement | Module | Status | Evidence | Remaining work |
|---|---|---|---|---|---|
| 1 | Marketing Admin and Executive sign-in; tokens issued per website; account re-checked on every request | CRM auth | PASS | `server/src/lib/auth.ts:11-26`, `routes/auth.ts:42-63`. Tests: api.test "authentication", security-fixes 18. Browser: both roles signed in | Lockout message reveals that an account exists (Low) |
| 2 | Admin vs Executive permissions | CRM | PASS | `isCrmAdmin` checks across `routes/crm/*`. Browser: the executive has no Team menu, the performance report shows only their own data, and "My companies" shows only their own | `crm.reports` permission is defined but never checked (Informational) |
| 3 | Executive accounts: create, deactivate, reset password | CRM Team | PARTIAL | `routes/users.ts:36-79`, `apps/shared/users.jsx` | **Filling a placeholder slot leaves the account inactive (M2).** Every edit logs the user out (Low). No CRM-side test |
| 4 | 5 active executives plus 5 inactive slots | CRM Team | PARTIAL | Seed `server/src/seed.ts:15-24`. Browser: Team shows exec1–5 active and exec6–10 as placeholders | Created by the seed script only; no cap on active executives. Real names are pending (X3) |
| 5 | Dashboard numbers from real data (no fake stats) | CRM | PASS | `crm/insights.ts:11-41` → `Dashboard.jsx`. Browser: all numbers match the (empty) CRM data | No test checks the numbers |
| 6 | Office attendance check-in/out | CRM | PASS | `crm/attendance.ts:13-117`. Tests: api.test, manual-priority1 6. Browser: page, filters, CSV and change history | Ignores the workspace for MD/admins who switch between demo and live (Low) |
| 7 | Company-visit check-in/out as a separate workflow | CRM | PASS | Separate table and routes (`crm/visits.ts:143-176`). Test: api.test "office attendance is separate from visit check-in". Browser: two separate dashboard cards | — |
| 8 | Companies and contacts management | CRM | PASS (contacts PARTIAL) | `crm/companies.ts:33-194`. Tests: manual-priority1, security-fixes 10 | The "Remove contact" button is shown to executives, but the API refuses them (Low) |
| 9 | Company visit history | CRM | PARTIAL | `crm/visits.ts:122-139`, `CompanyDetail.jsx:43` | Visits entered in Next.js never appear in CRM lists. Browser: companies show "1 visit", but the Visits page is empty. The company page shows only the latest 50 visits. Links to other executives' visits lead to a 403 page |
| 10 | Visiting-card upload, shared among executives (agreed Priority 2a rule) | CRM | PASS | `crm/visits.ts:231-243`, `services/fileAccess.ts:39`. Tests: priority2a "visiting cards stay visible…" | No way to delete or replace a wrong card |
| 11 | Executives cannot see other executives' data | CRM | PASS | Own-data-only lists; company-detail hiding in `companies.ts:84-96`. Tests: security-fixes 1. Browser: as executive | Lead code and status on company detail are not hidden (Low) |
| 12 | Follow-up reminders: 2 days, 1 week, 1/2/3/4 months, "Not available" = 3 days, custom date/time | CRM | PASS | `lib/constants.ts:9-18`, `services/followups.ts`. Test: unit.test "follow-up scheduling". **Browser: all eight options seen in the form** | — |
| 13 | Reminder notifications | CRM | PARTIAL | `services/reminders.ts` runs every 60 s. Test: api.test "the reminder job raises a persistent notification once" | In-app only, and only while the API is running (no production host yet). **Editing a visit report moves or cancels follow-ups (M1)** |
| 14 | Leads: create, edit, track, status | CRM | PASS | `crm/leads.ts:23-87`. Tests: api.test "sends the lead once…", "recruitment can return a lead" | Deleting a lead also deletes the visit's requirement lines (Low) |
| 15 | Lead conversion into the ERP | CRM→ERP | PASS | `services/leads.ts:31-111`, `routes/erp/leads.ts`. Tests: api.test "parallel conversions…", "a failed conversion is rolled back…", security-fixes 5 | Requirements left unticked can never be converted later (Informational) |
| 16 | Duplicate prevention, retry, conversion history | CRM→ERP | PASS | Conditional claim (`services/leads.ts:67`), unique `lead_conversions.leadId`, `lead_transfer_events` log shown in both apps | **Return-lead and convert can race (M3, suspected)** |
| 17 | CRM reports, performance, CSV exports | CRM | PASS | CSV for attendance, companies, visits, follow-ups, leads and performance, with a CSV formula-injection guard. Test: api.test "performance report and CSV exports". Browser: performance page for admin and executive | Only the performance and visits CSVs are tested |
| 18 | Audit history | CRM | PARTIAL | `audit()` on all CRM changes and logins | No CRM screen shows company, contact or user change history. Failed logins are not recorded |
| 19 | No dead buttons | CRM | PARTIAL | — | Three dead links/buttons on company detail (Low, J) |
| 20 | Domestic Workers module | ERP V4-1 | PASS (with defects) | `routes/erp/domestic.ts`, `services/domestic.ts`; 22 tests. Browser: list, tabs, detail; masked QID; the recruitment team cannot reach money tabs or endpoints (403) | Contract documents can be opened by any ERP user (M9). "Enquiries" counts every case (Low). Delete from Next.js errors once ERP documents exist (H1). D1–D6 BLOCKED |
| 21 | Corporate Placements module | ERP V4-2 | PASS (with defects) | `routes/erp/corporate.ts`; 17 tests. Browser: vacancies, placements, fees. The recruitment team gets 403 on fees; placement detail shows only a "has fee" flag | Fee can be lowered below the amount received, and a placement can leave "Joined" after receipts (M10). No sorting. Next.js delete cascades into fees and receipts (H1). C1–C4 BLOCKED |
| 22 | Contracts module | ERP V4-3 | PASS | `routes/erp/contracts.ts`, `services/contractStore.ts`; 24 tests, including one that reads a contract file written by Next.js. Browser: library with 4 contracts and v1 download. The recruitment team gets 403 | Virus scan is a placeholder that always passes (Informational). No sorting. Production key and storage settings (H2). K1–K3 BLOCKED |
| 23 | Warranty / Replacement module | ERP V4-4 | PASS | `routes/erp/warranty.ts`; 21 tests. Browser: list of 2 cases | The company picker cannot find Corporate companies (Low). Replacement worker not checked against the client (Low). W1–W4 BLOCKED |
| 24 | Demand Letters module | ERP V4-5 | PASS | `routes/erp/demandLetters.ts`; 21 tests. Browser: 4 letters; DL-1004 has 2 versions | Next.js ignores ERP archiving (H3). L1–L3 BLOCKED |
| 25 | Tickets (air tickets / travel / arrivals) module | ERP V4-6 | PASS | `routes/erp/tickets.ts`, `services/travel.ts`; 23 tests. Browser: board with 9 records and the travel panel on the candidate page | No sort control in the UI (Low). No archive (neither Next.js nor the plan has one). TK1–TK3 BLOCKED |
| 26 | Tasks module | ERP V4-7 | PARTIAL | `routes/erp/tasks.ts`; 27 tests. Browser: 10 tasks; the recruitment team can assign only to themselves | **No CSV export (M5).** "Add task" buttons on detail pages and due-date notifications not built. T1–T3 BLOCKED |
| 27 | Service Fees module | ERP V4-8 | PASS (with defect) | `routes/erp/serviceFees.ts`; 22 tests. Browser: 2 agreements. The recruitment team gets 403 and a "Finance only" notice | **An ERP-cancelled invoice still counts as open in Next.js (H3).** No document upload on agreements. S1–S3 BLOCKED |
| 28 | All modules: list, detail, create, edit, search, filter | ERP | PASS | All eight route files plus pages; browser load of all 24 pages | Sorting is missing on corporate, contracts and the tickets UI |
| 29 | All modules: CSV export | ERP | PARTIAL | 7 of 8 modules (tested) | Tasks has none (M5) |
| 30 | All modules: archive / restore | ERP | PARTIAL | Domestic, corporate, contracts, warranty, demand letters, service fees (tested) | Tickets and Tasks have none. Next.js does not have it either; accept as an exception or add |
| 31 | All modules: delete restrictions | ERP | PASS in the ERP / FAIL across apps | Express guards are tested in every module | **Next.js deletes bypass them (H1)** |
| 32 | All modules: document upload, replace, version history | ERP | PASS | `services/documents.ts:30-58`, with row lock and old versions kept; tested in 5 modules. Browser: DL-1004 v1 and v2 | Tasks and Service Fees have no documents (not in the plan) |
| 33 | All modules: permissions | ERP | PASS (with defects) | API checks with the recruitment-team token: finance, contracts, fees and domestic money endpoints all return 403 | Contract documents inside modules (M9). Dashboard activity shows contract titles (M8). rec_admin finance access is not confirmed (G1) |
| 34 | All modules: Next.js data compatibility | ERP | PARTIAL | Shared counters, statuses and crypto; contract file round-trip test | H1, H3, and Next.js restore leaving stale archive fields (Low) |
| 35 | All modules: dashboard integration | ERP | PASS | `ModulesOverview.jsx`, the `/summary` endpoints. Browser: 10 tiles with values | "Enquiries" label (Low) |
| 36 | Pipeline: Interview → Offer Letter → Medical → QVC → Visa → Residence Permit → Ticket → Arrival → Deployed | ERP | PARTIAL | Browser: the 9-step tracker on the candidate page. `services/process.ts:9-28` | **ERP stage changes differ from Next.js (M11):** they can skip stages, never reach Visa Applied / RTP / Warranty, and cannot be undone. Needs a client decision |
| 37 | Companies and orders | ERP | PARTIAL | `routes/erp/orders.ts`, `companies.ts`. Browser: 5 companies and 5 orders. The order CSV has no money columns for the recruitment team | **An order can be created for a Corporate-only company (M6)** |
| 38 | Candidate management | ERP | PASS | `routes/erp/candidates.ts`, `services/process.ts`; candidate-delete tests | The delete check misses the warranty replacement link and the manual-CV link (Low). The delete message wording is wrong (Low) |
| 39 | CV submission and manual CV | ERP | PASS | `routes/erp/cv.ts`. Tests: manual-priority1, priority2a, api.test. Browser: CV intake (2) and the manual-entry button | Client decisions on submissions are not recorded in history (M7) |
| 40 | Interview records | ERP | PARTIAL | `routes/erp/interviews.ts`. Browser: 3 interviews | **A non-attendee can be marked Selected or Rejected, and decisions are not audited (M7)** |
| 41 | Agency order payments | ERP | PASS | `routes/erp/finance.ts:35-126`, with row locks. Tests: api.test, security-fixes 3/4 | — |
| 42 | Monthly cost tracking | ERP | PASS | `finance.ts:277-308`. Browser: 12 months shown | The dashboard "received" figure includes agency deposits; Monthly does not (Low) |
| 43 | Client receipts and expenses | ERP and Next.js | PASS | Tests: manual-priority1, priority2a, finance-guards (Next.js) | Cancelled-entry totals are BLOCKED (A1) |
| 44 | Reference numbers | ERP and Next.js | PASS | `services/numbering.ts` uses the Next.js counters. The browser showed DL-1004, DW-004, CT-1004 and TK-1004 continuing the existing series | — |
| 45 | Reports and dashboard | ERP | PARTIAL | Dashboard and Modules tiles in the browser; CSV on every list | No reports hub in the ERP (Next.js has reports and visa master). "Candidates" count includes rejected (Low) |
| 46 | Existing Next.js app still works | Next.js | PASS (automated) / NOT VERIFIED (browser) | No Next.js source change since `2c07413`. Unit tests 74/74, typecheck, lint and build pass. With no cookie, `/login` returns 200 and pages redirect to it | In the browser, a session cookie left by a deleted test account caused a `/` ↔ `/login` loop. This is a defect that predates this branch (J, Low), and it blocked the browser check |
| 47 | Finance Step 1 protections intact | Next.js | PASS | `tests/finance-guards.test.ts` 5/5; no Next.js change since `2c07413` | — |
| 48 | A1/A2 policies untouched | Finance | BLOCKED (on hold, untouched) | See E | Waiting for the client |
| 49 | Shared Prisma schema; migrations only add | DB | PASS | 4 new migrations: ADD COLUMN, CREATE TABLE/INDEX, ADD CONSTRAINT only; no DROP, UPDATE or DELETE | Schema-vs-migration drift not checked (needs a shadow database) |
| 50 | Workspace (tenant) isolation | DB/API | PASS | Every Express query filters on `req.ws`; switching workspace needs the `workspace.switch` permission | Attendance and open-visit checks ignore the workspace (Low) |
| 51 | Encryption compatible with Next.js | DB/API | PASS (code) / FAIL (deployment settings) | Same AES-256-GCM format and key derivation; QID and contract round-trips verified earlier | H2 |
| 52 | Legacy importer (dry-run only) | Import | PARTIAL / BLOCKED | `services/legacyImport.ts`; legacy-import.test 7/7 | Never run on real backups (approval needed). V4 domestic, corporate and attachments not imported (G4) |
| 53 | Security review findings | Security | PASS (19 fixed + 1 kept by agreement), 5 partly bypassed | See F | H1, M4 |
| 54 | Deployment readiness | Deploy | FAIL | See K | No production host for the API or Vite apps; migrations; environment settings |

---

## C. CRM audit

**What works**
- **Sign-in and sessions.** Separate sign-in for each website; refresh tokens are rotated, accounts lock after failed attempts, and the account is re-checked on every request.
- **Dashboard.** Built from live queries and updated in real time. Browser: attendance card, visit card, five counters, the team list (5 active and 5 placeholder slots) and recent activity.
- **Office attendance vs company visits.** Separate tables, routes and screens. The admin can add or correct attendance, and every change keeps a history.
- **Companies.** List with filters for "My companies" / "All", outcome, search and archived only. CSV export, and archive/restore with a reason.
- **Company detail for other executives.** Visit reports and contact details of other executives' visits are hidden or reduced.
- **Visiting cards.** Shared among executives, as agreed in Priority 2a, and tested.
- **Follow-ups.** All eight scheduling options were seen in the form. Overdue / Today / Upcoming / Completed tabs and CSV export. A reminder job raises an in-app notification once.
- **Leads → Recruitment.** Six status tabs and CSV export. Conversion is idempotent and safe against parallel clicks, a failure rolls back and can be retried, and both apps show the event log.
- **Performance report.** The admin sees every executive; an executive sees only "Your activity". CSV and print.

**Defects found:** M1, M2, M3, M4 and several Low items (see J).

**Not verified**
- Real mobile GPS check-in on a phone.
- Notifications on a deployed host.
- The full reset-password flow through the UI (it has no automated test either).

**Original CRM V2.** Its source code is not in the repository; the only evidence of it is the importer mapping and the client gap list in `PROJECT_AUDIT.md`. Every item on that list exists in code.
- **Partial:** executive slots and persistent reminders, as listed in table B.
- **Not carried over:** the Next.js six-step sales pipeline (`pipelineStage`) is never set or shown by the CRM.

---

## D. Recruitment ERP audit (eight mandatory modules)

All eight modules exist, have navigation entries, load in the browser with the existing Next.js data, and have their own test files (177 tests in total). Each module's permissions are enforced on the server, which the recruitment-team API calls confirmed.

| Module | Tests | Browser (MD) | Recruitment-team checks | Key open items |
|---|---|---|---|---|
| Domestic Workers | 22/22 | 4 cases; tabs Sponsor cases / Guarantees / Sponsor payments / Refund claims | Money tabs hidden; payments and refunds 403; summary has no money; QID shown as `••••5678` | M9, H1, Low: "Enquiries", payment-correction gaps, edit allowed on archived case. BLOCKED: refund formula (on-screen text and formula disagree), guarantee from handover, worker model |
| Corporate Placements | 17/17 | 2 vacancies, 3 placements, 2 fees | Fees 403; detail shows only `hasFee` | M10, H1, no sorting. BLOCKED: fee basis, candidate records, replacement |
| Contracts | 24/24 | 4 contracts, v1 download, division filters | 403 on every contract endpoint | H2 (production key/storage), virus-scan placeholder. BLOCKED: K1 rec_admin access, agency agreements, alert recipients |
| Warranty / Replacement | 21/21 | 2 cases | Allowed (no money) | Low: Corporate company picker, replacement checks. BLOCKED: 3-month labour period ("illustrative"), statuses |
| Demand Letters | 21/21 | 4 letters | Allowed | H3 (Next.js ignores archive). BLOCKED: L1–L3 |
| Tickets (air travel / arrivals) | 23/23 | 9 records, alert chips (booking party, missing flight, driver) | Allowed | No sort control, no archive. BLOCKED: master record, ticket cost and payer |
| Tasks | 27/27 | 10 tasks; My / Created by me / All | Assign to self only, no "All", no delete (seen in the earlier check) | **M5 no CSV**, no "Add task" buttons, no due-date notification. BLOCKED: escalation, extra statuses, e-mail/WhatsApp |
| Service Fees | 22/22 | 2 agreements; Agreements / Invoices / Receipts | 403 plus "Finance only" notice | **H3**, no agreement documents, no service-charge panel on order/company. BLOCKED: S1–S3 |

**Gaps against the original V4 workflow** (from the V4 workflow file and the plan)
- **Tickets.** No V4 ticket status (Pending / Booked / Issued). In V4, ticket, arrival and deployment dates moved the stage; here only "Done" on the tracker does. No bulk Visa & Deployment row editor.
- **Reminders.** These V4 reminders were not ported:
  - offer letter unsigned for more than 3 days;
  - QVC / medical within 7 days;
  - agency balance due within 14 days.
- **Domestic.** V4 kept one row per worker, with advance and balance. The new module is case-based, and the worker is a free-text name.
- **Corporate.** The V4 free fee multiplier is gone (C1).
- **Documents.** The V4 Document Centre had 24 document types. How they map to the new per-module categories was not checked (NOT VERIFIED).
- **Fees and stages.** The V4 per-order recruitment-fee payer column is not in the schema (S1). V4's "Withdrawn" stage is imported as Rejected.
- **Legacy data.** V4 domestic, corporate and attachment data is not imported (G4).

---

## E. Existing ERP compatibility (Next.js)

**Code and tests**
- **Unchanged code.** No file under `src/` or `tests/` has changed since Finance Step 1 (`git diff 2c07413..HEAD -- src tests` is empty).
- **Tests and builds.**
  - Next.js unit tests: 74/74, including `finance-guards.test.ts` 5/5 (Finance Step 1).
  - Typecheck, lint and `next build` (43 pages) pass.
- **Schema change.** The schema change only adds columns. Next.js reads the same tables; the new columns are nullable or have defaults.

**Compatibility problems found** (they come from both apps writing to one database; Next.js code itself was not changed)
- **H1. Next.js deletes bypass the ERP's delete guards.**
  - **Silent cascades.** These Next.js deletes remove ERP-uploaded documents and related ERP rows without warning:
    - candidate (`src/lib/repo/mutations.ts:140-148`);
    - order (`:94-104`);
    - visit;
    - CV intake item.
  - **Database errors.** These deletes fail with an unhandled database error instead:
    - domestic case, placement, demand letter or warranty case that has ERP documents;
    - order that has CV submissions;
    - company that has CRM leads.
- **H3. Next.js does not know the ERP's cancelled and archived states.**
  - Service invoices cancelled in the ERP: Next.js does not read `cancelledAt`.
  - Service-fee agreements and demand letters archived in the ERP: Next.js does not read `archivedAt`.
  - Result: Next.js still shows these records as open or editable.
- **Low.** A Next.js contract restore leaves the ERP's archive reason and archiving user filled in.
- **Low (predates this branch).** A valid session cookie for a deleted or deactivated user loops between `/` and `/login`:
  - `src/lib/auth/session.ts:24` checks only the signature;
  - `src/app/login/page.tsx:16` then redirects to `/`;
  - `src/lib/auth/dal.ts:14` redirects back to `/login`.

**A1/A2 confirmation**
- Next.js cancelled-entry totals, dashboards, reports and exports are unchanged (`dashboard-v8.ts:33` still counts all entries; this is A1, on hold).
- Hard-delete, Clear All Finance and Clear Workspace are unchanged.
- `clearWorkspaceData` covers all the new tables and deletes in a valid order, so the new foreign keys do not block it.
- No receipt or payment delete was added in the ERP.

**Not run in this audit:** `npm run test:db` and `npm run test:v8`. They reset the demo workspace, which would delete the UI-V4 records you asked to keep. They last passed at `0942cb4` (76 and 108 checks), and no Next.js code has changed since. Status: NOT VERIFIED in this audit.

---

## F. Security audit

**Source of the list.** The earlier review's 20 findings were rebuilt from the tests added in `0942cb4` (`server/test/security-fixes.test.ts`, `candidate-delete.test.ts`); the numbering may differ from the original list. Each fix was re-checked in the code.

| # | Finding | Status | Evidence |
|---|---|---|---|
| 1 | Executive could see other executives' visit reports, contacts and GPS on a shared company | Fixed | `routes/crm/companies.ts:84-97` |
| 2 | Visiting cards shared between executives | **Kept: the agreed Priority 2a rule** (client question X1) | `services/fileAccess.ts:39`; priority2a tests |
| 3 | Agency payment overpay race; total edited below the amount paid | Fixed | `routes/erp/finance.ts:58-62, 74, 96-97` (row lock) |
| 4 | Agency payment cancel race | Fixed | `finance.ts:116-117` |
| 5 | Interview travel/other costs shown to non-finance users | Fixed | `routes/erp/interviews.ts:32-64` |
| 6 | Lead conversion exposed money; double-conversion race | Fixed | `routes/erp/leads.ts:57-64`, `services/leads.ts:67` |
| 7 | Dashboard activity showed money rows to non-finance users | Fixed; still shows contract titles (M8) | `routes/erp/dashboard.ts:9-23` |
| 8 | Visa quota used > quantity, or order of another company | Fixed | `routes/erp/companies.ts:143-163` |
| 9 | Order linked to an agency in another workspace | Fixed | `routes/erp/orders.ts` |
| 10 | Order delete without guards | Fixed in the ERP; **bypassed from Next.js (H1)** | `orders.ts`; `src/lib/repo/mutations.ts:94-104` |
| 11 | Executive could edit another executive's company or contacts without audit | Fixed in the companies route; **bypassed through the visit report (M4)** | `crm/companies.ts:98-174`; `crm/visits.ts:61-83` |
| 12 | Double submission on visit check-in/report | Fixed | `crm/visits.ts:53-56, 150, 169, 213` |
| 13 | One CV intake item could create two candidates | Fixed | `routes/erp/cv.ts:106-112, 156-162` |
| 14 | Interview could include candidates of another client/order | Fixed | `interviews.ts:76` |
| 15 | Assignee not checked against app access | Fixed | `lib/auth.ts:38-45` (`assertAppUser`) |
| 16 | Error logs leaked query text and personal data | Fixed | `lib/errorHandler.ts:9-24` |
| 17 | ERP client-visits list exposed GPS and person-met phone/e-mail | Fixed in the list; lead detail still returns phone/e-mail (Low) | `routes/erp/leads.ts:21-24`; `services/leads.ts:10-18` |
| 18 | User picker exposed e-mails and roles | Fixed | `routes/users.ts:15, 27` |
| 19 | `mustChangePassword` not enforced | Fixed in the API; not in Next.js or the realtime socket (Low) | `lib/auth.ts:8, 20` |
| 20 | Candidate delete without lock or blockers | Fixed in the ERP; **bypassed from Next.js (H1)** | `routes/erp/candidates.ts:104-124`; `src/lib/repo/mutations.ts:140-148` |

**Checked and passing**
- **Hashing and sessions.**
  - Passwords are hashed with argon2id for the new roles and bcrypt for the old ones.
  - Refresh tokens are rotated, and a reused token revokes the whole session family.
  - Sessions are revoked when the password changes.
  - Helmet, a CORS allow-list and rate limits are set.
  - Next.js refuses CRM and recruitment-team roles.
- **Server-side permission checks.** Every ERP module checks permissions on the server. During the browser pass, the recruitment-team token got 403 on:
  - finance (agency orders, monthly cost, entries);
  - service fees;
  - contracts;
  - corporate fees;
  - domestic payments and refunds.

  A CRM token got 401 on the ERP.
- **Sensitive data.** The sponsor QID is encrypted and masked, and the cipher text is never returned. Order CSVs have no money columns for non-finance users.
- **Uploads.**
  - File type is checked against the file's content, not just its name.
  - File names are cleaned and storage paths are made safe.
  - Downloads are filtered by workspace and permission and sent with `nosniff`.
- **Contract downloads** are audited.

**New security issues:** H1, M4, M8, M9 and Low L1–L10 (see J).

---

## G. Database and integration audit

| Item | Result | Evidence |
|---|---|---|
| Migrations only add | **PASS** | `20261210…`, `20261211…`, `20261212…`, `20261213…`: no DROP, MODIFY, RENAME, UPDATE, DELETE or INSERT; every NOT NULL column has a default. Models grow from 35 to 53 |
| Schema matches the migrations | NOT VERIFIED | Needs `prisma migrate diff` against a shadow database (not allowed in this audit) |
| Foreign-key delete behaviour vs existing Next.js deletes | **FAIL (H1)** | CASCADE on documents → client/visit/order/candidate/CV-intake (`schema.prisma:1282-1285`), plus contacts, CRM follow-ups and CV-submission items. RESTRICT on CRM leads, conversions, visa quotas, CV submissions, and V4-module documents |
| Transactions and row locks on money writes | PASS, except M10 | Agency orders and service fees lock rows; the corporate fee edit has no lock or "below received" check |
| Concurrent requests | PASS | Conversion, CV intake, visit, payment and invoice paths use row locks or conditional claims, with tests (parallel conversion, double intake) |
| Workspace isolation | PASS (Low exceptions) | `req.ws` on every query; attendance and open-visit checks are the exceptions |
| Reference numbers | PASS | Same counter table and prefixes as Next.js (ORD, DL, DW, RF, RC, SI, CT, TK, VC, PL, WR, CS) |
| Encryption | PASS (code) / risk (H2) | Same algorithm, layout (IV 12 + tag 16) and key derivation; the key must be identical in both apps |
| File storage | Risk (H2) | Express defaults to disk unless `VERCEL` is set; Next.js on Vercel uses the database. The apps would not see each other's files |
| Statuses and enums | PASS | Express imports `src/lib/config`, `domain/rules`, `domain/v8` and `lifecycle` directly |
| Clear Workspace with the new tables | PASS (behaviour unchanged, A2 on hold) | `src/lib/repo/seed.ts:15-46` covers all 42 workspace tables in a valid order |
| CRM→ERP integration | PASS | Conversion, retry and history (section B, rows 15–16) |
| Data changed by this audit | Local only | Four temporary users created and deleted; their login activity rows were detached (user set to empty). No business record was created, changed or deleted |

---

## H. Test results (run during this audit, commit `482ac24`)

| Command | Result | Passed | Failed | Skipped | Warnings / notes |
|---|---|---|---|---|---|
| `cd server && npx vitest run` | PASS | 295 (18 files) | 0 | 0 | Runs on the separate `*_test` database, never the dev or demo data. Per file: api 26, candidate-delete 3, contracts 24, corporate 17, demandLetters 21, documents-safety 3, domestic 22, legacy-import 7, manual-priority1 18, priority2a 21, realtime 3, security-fixes 26, serviceFees 22, tasks 27, tickets 23, unit 10, warranty 21, workspace-clear 1 |
| `npx vitest run` (Next.js) | PASS | 74 (8 files) | 0 | 0 | access 7, dbconfig 6, domain 19, finance-guards 5, forms 5, importer 10, v8 19, xlsx 3 |
| `cd server && npx tsc --noEmit -p .` | PASS | — | 0 errors | — | — |
| `npm run typecheck` (Next.js) | PASS | — | 0 errors | — | — |
| `npx eslint` (Next.js) | PASS | — | 0 | — | 0 warnings |
| `npx eslint -c <temporary config> apps/erp/src apps/crm/src apps/shared` | PASS | — | 0 errors | — | **2 warnings** (react/jsx-key): `apps/crm/src/pages/VisitDetail.jsx:56`, `apps/erp/src/pages/LeadDetail.jsx:25`. The Vite apps have **no lint configuration in the repository**; a temporary configuration outside the repo was used |
| `npx next build` | PASS | 43 pages | 0 | — | No warnings |
| `vite build` for `apps/erp` and `apps/crm` (output to a temporary folder) | PASS | — | 0 | — | No warnings |
| `npm run test:db` / `npm run test:v8` | **NOT RUN – NOT VERIFIED** | (76 / 108 at `0942cb4`) | — | — | Not run: they reset the demo workspace and would delete the UI-V4 records |
| API integration (browser, recruitment-team token, read-only) | PASS | 13 checks | 0 | — | Money and contract endpoints 403; domestic summary has no money; QID masked; CRM token refused by the ERP |
| Browser: CRM marketing admin | PASS | 8 pages | 0 | — | Follow-up options verified |
| Browser: CRM marketing executive | PASS | 4 pages | 0 | — | Restricted navigation and data |
| Browser: ERP MD | PASS | 24 pages, candidate detail, dashboard | 0 | — | Module tiles show values |
| Browser: ERP recruitment team | PASS | Navigation plus API checks | 0 | — | Money, contracts, fees and team hidden |
| Browser: Next.js | **NOT VERIFIED** | — | — | — | Leftover-cookie redirect loop (Low defect, predates this branch); without a cookie `/login` returns 200 |

---

## I. Outstanding client decisions

| ID | Decision | Why it matters | Functionality affected |
|---|---|---|---|
| A1 | Do cancelled entries count in totals, dashboards, reports and exports? | Money figures differ depending on the answer | Next.js and ERP finance totals, reports and exports (also part of H3) |
| A2 | May money records ever be hard-deleted? Clear All Finance and Clear Workspace policy | Data loss vs audit trail | Delete buttons; Next.js cascades for corporate fees and receipts (H1); clear tools |
| G1 | Permission model: should `rec_admin` have finance and task-assign rights (Next.js: MD and Nitija only)? | Who sees money | All finance screens, Tasks, Service Fees |
| G2 | Which records may be hard-deleted and which only archived? | The ERP has stricter rules than Next.js | All delete buttons; the H1 fix |
| G3 | Retire the Next.js screens once the ERP pages are in use? | Both apps edit the same rows (H1, H3) | Whole Next.js app |
| G4 | Import V4 domestic, corporate and attachment data? | Old records are missing | Importer |
| D1–D6 | Domestic: worker vs case model, guarantee start, legacy advance/balance, **refund formula** (text says "plus government fees", the formula subtracts them), single ledger, categories | Refunds are money | Domestic module |
| C1–C4 | Corporate: fee basis/multipliers, candidates as full records, fee clock and replacement, company in both divisions; leaving "Joined" after receipts (M10) | Fees are money | Corporate module |
| K1–K3 | Contracts: who may view and upload (rec_admin?), agency agreements, alert days and recipients | Confidentiality | Contracts; M9 |
| W1–W4 | Warranty period (labour 3 months is "illustrative"), replacement rules, domestic complaints, statuses | Customer obligations | Warranty |
| L1–L3 | Demand letters: extra statuses and validity, structured quantities, letter-to-order cardinality | Workflow | Demand Letters |
| TK1–TK3 | Tickets: which record is the master (travel record vs 9-step tracker), ticket cost and payer | Stage moves and costs | Tickets; M11 |
| T1–T3 | Tasks: escalation threshold and recipient, extra statuses and automatic tasks, e-mail/WhatsApp | Notifications | Tasks |
| S1–S3 | Service fee meaning (V4 per-candidate vs V8 client charge), trigger stage, worker lines, tax, currency | Invoicing | Service Fees |
| P1 (new) | Stage rules: V4 "derive stage from tracker" or the Next.js step-by-step lifecycle with undo? | The two apps move candidates differently | Candidate pipeline (M11) |
| P2 (new) | May a visit report update company and contact details for a company the executive does not own? | Data ownership | CRM visits (M4) |
| X1 | Executives see each other's visiting cards (agreed Priority 2a rule): confirm | Privacy | CRM |
| X2 | "Not available" follow-up = retry in 3 days: confirm | Reminders | CRM |
| X3 | Real names and contacts of executives 1–5 | Accounts | CRM Team |
| Ops-1 | Hosting for the Express API and the two Vite websites; domain/subdomain plan | Nothing can go live without it | Whole CRM and ERP website |
| Ops-2 | IMAP mailbox credentials for CV import | E-mail CV import cannot run | CV intake |

---

## J. Bugs and recommendations

Fix effort: **S** = small (under 1 hour), **M** = medium. "Confirmed" means the coordinator re-read the code.

### High

| ID | Defect | Evidence | Reproduction | Recommended fix |
|---|---|---|---|---|
| H1 | **Next.js deletes bypass the ERP delete guards.** They silently delete ERP-uploaded documents and related rows, or crash with a database error (confirmed). | `src/lib/repo/mutations.ts:140-148` (candidate: no checks), `:94-104` (order), `:52-64` (company), `mutations-more.ts:149-162`, `mutations-3.ts:115-120`, `mutations-v8.ts:353-365`; `prisma/schema.prisma:1282-1285` (document cascades) | 1. Upload a CV and passport in the ERP for a candidate. 2. Delete the candidate in Next.js: the documents and process rows are gone with no warning. 3. Delete an order with CV submissions, or a domestic case with ERP documents: unhandled error | Port the ERP guards (`server/src/routes/erp/candidates.ts:104-124`, the order guards, a leads check for companies, document checks) into the Next.js delete functions. Turn foreign-key errors into a clear message. Optionally, a later migration that changes the document cascades to RESTRICT (it only adds). The money-record part follows A2. (M) |
| H2 | **The API does not enforce the shared encryption key and file storage settings** (confirmed). | `server/src/env.ts` does not declare `DATA_KEY`, `SESSION_SECRET`, `STORAGE_DRIVER` or `STORAGE_DIR`, and `server/.env.example` omits them. `services/contractStore.ts:23` defaults to disk outside Vercel; `lib/crypto.ts:11` | Start the API with no `DATA_KEY` and a different `SESSION_SECRET` from Next.js, or with no `STORAGE_DRIVER`. Upload a contract in the ERP and open it in Next.js: decryption fails or the file is not found | Require these variables when `NODE_ENV=production`; default `STORAGE_DRIVER=db` in production; add a startup key fingerprint check; document that `DATA_KEY` must equal the Vercel value. (S) |
| H3 | **Next.js treats ERP-cancelled and ERP-archived records as live** (confirmed). | Next.js reads service invoices without `cancelledAt` (`src/app/(app)/service-fees/page.tsx:18-35`, `src/lib/repo/dashboard-v8.ts:28,36`, `mutations-v8.ts:204`). There is no `archivedAt` filter for service-fee agreements or demand letters anywhere in `src/` | Cancel an invoice in the ERP, then open Next.js Service fees: it shows as outstanding, offers "+ Receipt" and blocks re-invoicing | Filter `cancelledAt: null` / `archivedAt: null` in Next.js reads and writes, or retire those Next.js screens (G3). The dashboard-total part overlaps A1, so get that decision first. (S–M) |

### Medium

| ID | Defect | Evidence | Reproduction / effect | Recommended fix |
|---|---|---|---|---|
| M1 | Editing a visit report marks the executive's other open follow-ups for that company as completed, and recreates the visit's own follow-up from today (a custom date is lost). Confirmed | `server/src/routes/crm/visits.ts:93-96` via `PUT /:id` (`:202`, `applyReport`) | Check out V1 with "1 week" and V2 with "2 days" on the same company, then edit V1's report: V2's follow-up becomes "Superseded" | Supersede only on check-out or record; on edit, keep the follow-up unless its type or note changed. (S) |
| M2 | Filling a reserved executive slot leaves the account inactive, so the new executive cannot sign in. Confirmed | `apps/shared/users.jsx:41` (form sends `active:false` taken from the placeholder); `server/src/routes/users.ts:59` | Team → exec6 → enter name and e-mail → Save → sign in as exec6: "account not active" | Default `active` to true for placeholders, or force it on when a slot is filled. (S) |
| M3 | Return-lead and convert can both succeed (race). Suspected | `server/src/services/leads.ts:118-120` (unconditional update) | Two users press Convert and Return on the same lead at the same moment | Conditional `updateMany` on PENDING/FAILED inside the transaction. (S) |
| M4 | A visit report updates company details and existing contacts without the ownership check from finding #11, and contact changes are not audited. Confirmed | `crm/visits.ts:61-83` | Executive B reports on company X (not theirs) with a matching contact name: the contact's phone and e-mail are overwritten | Client decision P2; at minimum, audit the changes and fill only empty fields. (S) |
| M5 | Tasks has no CSV export (required for every module). Confirmed | `server/src/routes/erp/tasks.ts`, `apps/erp/src/pages/Tasks.jsx` (no `csv`) | No Export button on the Tasks page | Add `?format=csv` with the same filters, plus a button. (S) |
| M6 | An order can be created for a Corporate-only company; Next.js refuses this. Confirmed | `server/src/routes/erp/orders.ts:48-52` vs `src/lib/repo/mutations.ts:77` | `POST /api/erp/orders` with a Corporate company returns 201 | Add the same segment check on create and edit. (S) |
| M7 | Interviews accept Selected/Rejected for a non-attendee (Next.js refuses), and interview and CV-client decisions that change a candidate's stage write no history. Confirmed | `server/src/routes/erp/interviews.ts:94-117` vs `mutations-v8.ts:332`; `routes/erp/cv.ts:198-215` | `attended:'No', decision:'Selected'` returns 200 and the candidate moves | Add the attendance check; call `audit()`. (S) |
| M8 | Dashboard recent activity shows contract titles and download file names, and other people's task titles, to users without contract or task rights. Confirmed | `server/src/routes/erp/dashboard.ts:23` (filters money only; contracts are audited under their own entity) | Recruitment-team user opens the dashboard after a contract upload | Also exclude contract rows without `erp.contracts.view`, and limit task rows. (S) |
| M9 | "Domestic contract" and "Corporate contract" documents attached to cases or placements can be opened by any ERP user, bypassing the contract permission (K1). They are also not encrypted. Confirmed | `server/src/services/fileAccess.ts:24-26`; categories `services/domestic.ts:21`, `services/corporate.ts:15` | Recruitment-team user opens a domestic case with a contract document and downloads it | Gate those categories behind `erp.contracts.view`, or remove them and use the Contract Library. (S) |
| M10 | A placement fee can be set below the amount already received, and a placement can leave "Joined" after receipts (Next.js behaves the same). Confirmed | `server/src/routes/erp/corporate.ts:298, 378-397` | Fee 10,000 → receipt 5,000 → edit the fee to 1,000: outstanding goes negative | Lock and check like agency orders (`finance.ts:74`). This changes a rule, so confirm C1–C4 first. (S) |
| M11 | ERP stage changes differ from the Next.js lifecycle: they can skip stages, never reach Visa Applied / RTP / Warranty, and have no undo | `server/src/services/process.ts:9-28`, `server/src/lib/constants.ts:22-32` vs `src/lib/domain/lifecycle.ts` | Mark Visa as Done on a CV-Submitted candidate: the stage jumps to Visa Printed | Client decision P1; add an MD/Nitija stage-correction action. (M) |

### Low

| Area | Defect | Evidence | Fix |
|---|---|---|---|
| CRM | Every Team edit logs the edited user out | `routes/users.ts:64` | Revoke sessions only when the role changes |
| CRM | Dead links: other executives' visits and leads open a 403 page; "Remove contact" shown to executives | `apps/crm/src/pages/CompanyDetail.jsx:34,43,45,61` | Render as plain text, and hide the button |
| CRM | Attendance and open-visit checks ignore the workspace (MD/admin only) | `crm/attendance.ts:18,22,33`; `crm/visits.ts:140,146,151` | Add `workspace` |
| CRM | Deleting a lead deletes the visit's requirement lines | `schema.prisma` LeadRequirement (cascade); `crm/leads.ts:83` | Set `leadId` to null first |
| CRM | Visits entered in Next.js are not listed in the CRM (company shows "1 visit", Visits page empty: seen in the browser) | `crm/visits.ts:125` (`userId != null`) | Label as ERP visits, or document it |
| CRM/Auth | An old reset token stays valid after a new one is issued; the lockout message reveals that the account exists; two refreshes at once can revoke the session family | `routes/users.ts:69-79`; `routes/auth.ts:49, 65-85` | Invalidate earlier reset tokens; use the same message; serialise refresh |
| ERP | Candidate delete check misses the warranty replacement link and the manual-CV intake link; the confirmation says "Documents stay stored", but the delete is refused when documents exist | `routes/erp/candidates.ts:111-118`; `CandidateDetail.jsx:21` | Add the checks; fix the wording |
| ERP | Domestic "Enquiries" tile counts every case ("no fake stats" rule) | `routes/erp/domestic.ts:70` | Count status "Customer Enquiry", or rename to "Cases" |
| ERP | Dashboard "candidates" includes rejected ones; "received" includes agency deposits, unlike Monthly | `routes/erp/dashboard.ts:18,31-35` | Align the filters |
| ERP | Warranty company picker cannot find Corporate companies; replacement worker not checked against the client; archived domestic case can be linked | `WarrantyCommon.jsx` → `companies.ts:32`; `warranty.ts:71-133` | Search all segments; add the checks |
| ERP | A domestic contract can link any order | `routes/erp/contracts.ts:219-246` | Refuse an order on domestic contracts |
| ERP | Domestic payment correction: no receipt number when the direction changes to Incoming; archived cases can be edited | `routes/erp/domestic.ts:342, 464-480` | Issue the receipt number; check the case is active |
| ERP | Lead detail still returns the person-met phone and the client's phone/e-mail (left over from #17) | `server/src/services/leads.ts:10-18` | Use `select` |
| ERP | Mailbox sync is open to every ERP user, and IMAP error text is returned to the browser | `routes/erp/cv.ts:36-37` | Admin only; generic error |
| ERP | No sorting on corporate lists or contracts; no sort control on Tickets | `corporate.ts:93,237,412`, `contracts.ts:96`, `Tickets.jsx:45-54` | Add sorting |
| Data | Domestic worker passport and mobile are unmasked for all ERP users; candidate passport numbers are stored in plain text | `routes/erp/domestic.ts` CSV and detail | Client decision on masking |
| API | Upload memory: 10 files × the size limit are held in memory per request | `services/files.ts:10` | Lower the file count or stream to disk |
| API | CSV guard prefixes negative numbers with `'` (they become text in Excel) | `lib/http.ts:20` | Exempt numbers |
| Next.js | Sessions survive a password change; `mustChangePassword` is not enforced (8-hour JWT) | `src/lib/auth/session.ts`, `dal.ts` | Add a session version check |
| Next.js | Leftover cookie for a deleted or deactivated user → endless redirect (predates this branch) | `src/lib/auth/session.ts:24`, `src/app/login/page.tsx:16`, `src/lib/auth/dal.ts:14` | The login page should check that the user is active before redirecting, or clear the cookie through a route handler |
| Next.js | Contract restore does not clear the ERP's archive reason or archiving user | `src/lib/repo/mutations-v8b.ts:40-48` | Clear both |
| Tooling | The Vite apps have no committed lint configuration; 2 jsx-key warnings | `apps/crm/src/pages/VisitDetail.jsx:56`, `apps/erp/src/pages/LeadDetail.jsx:25` | Commit an ESLint config for `apps/` |

### Informational

- **Contract virus scan.** It is a placeholder that always passes (`services/contractStore.ts`).
- **ERP-only safety rules.** These rules exist only in the ERP, not in Next.js, and need client sign-off (G2):
  - a letter's order must belong to its company;
  - a letter with documents cannot be deleted;
  - a deployed candidate cannot be deleted.
- **Realtime socket.** It checks only the token signature, not the database.
- **Default workspace.** Next.js defaults to `demo`, the API to the `DEFAULT_WORKSPACE` setting.
- **Attendance double-tap.** A second tap returns a duplicate-key error, not a friendly message.
- **Service-fee agreements.** Currency or amount can still change after invoices exist (same as Next.js).
- **Ticket board.** It loads up to 20,000 candidates per request; fine at today's volume.

---

## K. Deployment readiness

1. **Local development verification: PASSED.**
   - 369 automated tests pass, typechecks are clean, the builds succeed, and the browser checks for CRM and ERP (four roles) pass.
   - Limits: `test:db` / `test:v8` were not re-run (they would reset demo data), and the Next.js browser check was blocked by the leftover-cookie loop.
2. **Manager review: READY.** This report, `documentation/PROGRESS_REPORT.md` and the 11 commits are complete enough to review.
3. **Client acceptance: NOT READY.**
   - About 40 decisions (section I) are open, including A1/A2.
   - Several V4 behaviours (reminders, ticket status, stage rules, legacy data) depend on them.
4. **GitHub push: NOT YET.**
   - The code can be pushed to the `development` branch without touching `main`; a push creates only a Vercel *Preview*, as long as the production branch is `main`.
   - First, someone with Vercel access must confirm that:
     - the production branch is `main` on both Vercel projects;
     - Preview deployments do not use the production `DATABASE_URL`. This branch's Prisma client expects new tables and columns, so a Preview on the production database would error, and any action in it would write live data.
   - Alternatively, add a `vercel.json` that turns off deployments for `development`.
   - I could not check this: the connected Vercel account cannot see the live project.
5. **Production deployment: NOT READY.** Blockers:
   - **Fixable locally:**
     - H1, H2, H3 and the Medium defects;
     - add the missing settings to `server/src/env.ts` and `server/.env.example`;
     - an optional `vercel.json`;
     - committed lint configuration for the apps.
   - **Need production access:**
     - database backup, then `npm run db:migrate` (four migrations) **before** any merge or promote; the build does not run migrations;
     - choose and set up a long-running host for the Express API (Socket.IO and the reminder job cannot run on Vercel functions);
     - hosting for the two Vite websites, with `VITE_API_URL`;
     - the refresh cookie is SameSite=strict, so the API must be same-site with the websites (rewrite or subdomain), and WebSockets need a direct API address;
     - API settings: `JWT_ACCESS_SECRET`, `CORS_ORIGINS`, `COOKIE_SECURE=true`, a correct `TRUST_PROXY` (otherwise rate limits are shared by all users), `DEFAULT_WORKSPACE`, `DATA_KEY` identical to Vercel's, `STORAGE_DRIVER=db`.
   - **Need the client:**
     - the hosting choice;
     - IMAP credentials;
     - real executive names;
     - the decisions in section I.

---

## L. Final recommendation

**READY FOR MANAGER REVIEW**

**Why**
- **Built and passing.** Every planned and safely implementable piece of work exists and runs locally:
  - CRM;
  - all eight mandatory V4 modules;
  - CRM→ERP conversion;
  - documents;
  - the security fixes.

  Evidence:
  - 295/295 server tests and 74/74 Next.js tests pass;
  - typechecks, lint and three production builds pass;
  - 24 ERP pages and the CRM were checked in the browser for four roles.
- **Previous work intact.** Priority 1, Priority 2a and Finance Step 1 still pass their tests, and the A1/A2 policies are untouched.
- **Fully documented.** Nothing is hidden; every remaining defect and decision is in this report with file and line.

**Why not "ready for GitHub push" or "ready for production"**
- Three High defects (H1–H3) affect data integrity between the two apps and the production configuration.
- The Express API and the Vite websites have no production host.
- The production migrations and the Vercel Preview settings are unverified.
- The client decisions in section I are open.

**Recommended order after the manager's review**
1. Fix H1–H3 and the small Medium items on `development`.
2. Confirm the Vercel branch and Preview settings.
3. Push `development` (with approval).
4. Choose hosting.
5. Back up the production database and run the migrations.
6. Deploy with approval.

**Not done in this audit:** no push, merge, deployment, production change, real import or deletion of demo records.

## M. Remediation round (after this audit, same day)

The defects in section J were fixed on `development` after the audit. Sections A–L above describe the state **at `482ac24`** and are kept unchanged as the audit record; this section is the current status.

### High

| Id | Status | What changed | Regression tests |
|---|---|---|---|
| H1 | **Fixed** | Next.js deletes (client, order, candidate, visit, CV item, demand letter, domestic case, warranty case, placement, vacancy, agency) now refuse while ERP records depend on the row, with the Express wording. A remaining foreign-key error becomes a friendly message (`safeDelete`), never a raw DB error, and the transaction rolls back. Express candidate delete also checks the warranty-replacement and CV-intake links; the "Documents stay stored" wording was corrected | `tests/db-integration.ts` (+25 checks), `tests/db-v8.ts`, `server/test/remediation.test.ts` |
| H2 | **Fixed** | API validates `DATA_KEY` / `SESSION_SECRET` / `STORAGE_DRIVER` / `STORAGE_DIR` at start-up (`server/src/services/configCheck.ts`): it decrypts the newest sponsor QID and reads + checksums the newest contract file with the current settings. Production (`NODE_ENV=production`) refuses to start on any problem; development warns. Secret values are never logged. `server/.env.example` documents the variables (placeholders only). Local check: the API started against the dev DB with no warning, i.e. it read files written by the Next.js app | `server/test/config-check.test.ts` (foreign-key cipher detected, correct key passes, secret not echoed) |
| H3 | **Fixed (per row)** | Next.js Service Fees: cancelled invoices show "Cancelled", "—" outstanding and no receipt button; receipts on them are refused; archived agreements show "Archived", take no invoice/receipt/edit and are left out of pickers. Demand letters: archived letters are marked, filterable and not editable. Contract restore clears archive reason and user. **Aggregate totals unchanged (A1 on hold)**: dashboard service outstanding, the Service-charges report and the page's invoiced/collected column still include cancelled invoices | `tests/db-v8.ts` (+13 checks) |

### Medium

| Id | Status | Change |
|---|---|---|
| M1 | Fixed | Editing a visit report no longer completes other follow-ups; the visit's own follow-up keeps its due date unless the schedule changes; "No follow-up" removes it |
| M2 | Fixed | Filling a reserved executive slot activates it (API and form) |
| M3 | Fixed | `returnLead` is a conditional update; a racing return/convert cannot both win |
| M4 | Fixed | A visit report on another executive's company only fills empty company/contact fields; every contact change/addition is audited |
| M5 | Fixed | Tasks CSV export (same filters and visibility as the list) + Export CSV button |
| M6 | Fixed | ERP refuses orders for Corporate-division companies (Next.js wording) |
| M7 | Fixed | "A candidate who did not attend cannot be selected or rejected"; interview results and client CV decisions are audited |
| M8 | Fixed | Dashboard activity hides contract rows (no `erp.contracts.view`) and task rows (no `erp.tasks.assign`) |
| M9 | Fixed | Domestic / corporate contract documents open only with `erp.contracts.view` (MD, Admin Manager). Two older tests that expected the recruitment team to open them were updated |
| M10 | Fixed | A placement fee cannot be set below what was already received (row lock); a placement with receipts keeps its confirmed joining date |
| M11 | **Documented, not changed** | The ERP stage machine stays forward-only and restricted. Whether the Next.js lifecycle or the ERP machine is authoritative is client decision **P1** |

### Low

| Item | Status |
|---|---|
| Team edit logs the user out | Fixed: sessions end only on role change, deactivation or password change |
| CRM dead links / Remove-contact button | Fixed: other executives' visits and leads are plain text; Remove only for admins |
| Open-visit checks ignore workspace | Fixed (visits). **Attendance not changed**: its unique key is (user, day), so a per-workspace record needs a schema migration — deferred |
| Lead delete removes visit requirements | Fixed: they are kept and unlinked |
| Next.js visits hidden in the CRM | Fixed: CRM admins see them, labelled "(main website)"; executives unchanged |
| Reset tokens / lockout message / refresh race | Fixed: earlier tokens retired; a locked account answers a wrong password like an unknown one; a refresh claims the token with a conditional update (no double rotation). Reuse detection is unchanged (no grace window — it would weaken theft detection) |
| Candidate delete links + wording | Fixed |
| Domestic "Enquiries" tile | Fixed: counts "Customer Enquiry" cases |
| Dashboard rejected candidates / "received" incl. deposits | **Not changed** — dashboard calculations are on hold with A1 |
| Warranty picker / replacement / archived sponsor case | Fixed: all divisions searchable; replacement must belong to the case's company; an archived sponsor case cannot be newly linked |
| Domestic contract linked to an order | Fixed: refused |
| Domestic payment correction | Fixed: receipt number issued when corrected to Incoming; archived case's payments frozen. Detail corrections on archived cases stay allowed (existing deliberate rule) |
| Lead detail returns person-met phone | **Needs client decision**: the ERP lead screen shows it on purpose; who in recruitment may see the client contact's phone (new **P3**) |
| Mailbox sync open to all; IMAP error shown | Error fixed (generic message, details in server log). Who may run the sync is unchanged (**P4**) |
| Sorting | Fixed: corporate vacancies, placements, contracts (server + Sort control); Tickets Sort control. Corporate fee list keeps its fixed order |
| Domestic passport/mobile masking | Client decision (unchanged) |
| Upload memory | **Deferred**: needs streaming uploads; depends on the hosting choice (Ops-1) |
| CSV guard on negative numbers | Fixed: numeric values are exempt; text is still guarded |
| Next.js sessions survive password change; `mustChangePassword` | Fixed: the cookie carries a keyed password-version; a changed/reset password, deactivation or deletion ends it. Pages redirect a flagged user to Change password. Limits: server actions/API routes are not blocked for a flagged user; the Next.js admin reset does not set the flag. **Every Next.js user signs in once after deployment** (old cookies have no version) |
| Next.js redirect loop | Fixed |
| Contract restore stale fields | Fixed |
| Apps lint config + jsx-key | Fixed: `apps/eslint.config.mjs`, `npm run lint` in `apps/`; 0 problems |

### Security findings (section F)

The 20 findings stay as reported (19 fixed, #2 visiting cards kept per Priority 2a — the CRM visiting-card rule was not changed). This round adds: M4, M8, M9, the reset-token, lockout-message and refresh-race fixes, and the Next.js session version.

### Test results (this round)

| Suite | Result |
|---|---|
| Server vitest | **319/319** (20 files; +21 remediation tests, +3 config-check tests, +1 CSV unit) |
| Next.js vitest | 74/74 |
| Next.js DB scripts (on `lgm_nxcheck_test`) | db-integration 101 PASS / 0 FAIL; db-v8 121 PASS / 0 FAIL |
| Typecheck | Next.js and server pass |
| Lint | Next.js ESLint pass; apps ESLint 0 problems |
| Builds | Next.js `npm run build`, CRM and ERP Vite builds pass |
| Browser (local, temporary accounts removed afterwards) | ERP MD: Tasks Export CSV (200), Sort controls, Enquiries tile, UI-V4 records; ERP rec_team: contracts/finance/service fees 403, dashboard has no money; CRM executive: other people's visits are plain text; CRM admin: main-website visits listed; Next.js MD: stale-cookie loop gone, service fees and demand letters render with the new states |

UI-V4 demo records DL-1004 (74), DW-004 (81), CT-1004 (75), TK-1004 (75) are unchanged.

### Database

No new migrations in this round (the session version needs no column). All existing migrations were applied from scratch to a fresh local database (`lgm_nxcheck_test`) successfully. The production database still needs the additive migrations from the earlier `development` commits — see the deployment guide; this requires a backup and explicit approval.

## N. Release-readiness review (2026-12-11, after commit `010fb34`; changes since committed locally as `adf861b` on `development`, not pushed)

Scope: permission gaps G1–G9, CRM / ERP workflow verification, security regression, database / TiDB and hosting review, client
demo preparation. Nothing was pushed, merged or deployed; production was not accessed. Labels used below: **confirmed** = written
client requirement; **assumption** = current implementation choice awaiting the client; **recommendation** = new proposal, not built.

### N.1 Status inventory

**A. Implemented and verified (automated tests against a real MySQL test database; browser where stated)**
- Three login roles (MD, Nitija, Staff) with the MD's Roles & Access matrix applied by the Next.js app, the ERP API and the CRM
  API (restrict-only); Staff refused by the CRM. Browser: menus, direct URLs, view-only banners and disabled / hidden controls.
- **G1, G2, G3, G5, G6 (named modules), G7, G8 fixed in this round** — see `ROLE_PERMISSION_MATRIX.md` §10. Live check against the
  running servers with lowered levels: every expected refusal, and nothing refused at the standard levels.
- Authentication: hashing, 5-failure / 15-minute lockout shared by the three apps, per-IP limit, placeholder and inactive accounts
  refused, password change / reset / deactivation / role change end ERP / CRM sessions and live connections (60 s re-check),
  stale password version refused, file downloads per module and per workspace, foreign origins refused.
- CRM (marketing roles): office attendance (single check-in / check-out, admin-only corrections with history), visit check-in /
  check-out with report, contact details, requirements, visiting cards (images / PDF; disguised files refused), all eight follow-up
  options incl. custom date, complete / reschedule / cancel with reason, persistent reminders raised exactly once, leads send →
  ERP conversion (rollback, retry, race-safe, return to marketing), performance report and CSV. 5 real executive profiles + 5
  placeholders present locally; placeholders cannot sign in.
- ERP: companies before orders, orders, agencies, visa quotas, CV intake (file, manual entry without file, `.eml`; `.mbox` parser
  unit-tested), CV submissions, interviews, candidates with the forward-only nine-step tracker, versioned candidate documents,
  agency orders and payments, payments received and expenses (edit with history, admin cancel with reason, cancelled rows out of
  totals), monthly tracker, audit log, notifications, and the eight V4 modules (Domestic, Corporate, Contracts, Warranty, Demand
  Letters, Tickets = air travel / arrivals, Tasks, Service Fees) — each with its own API test file.
- Database: schema valid; 9 migrations; local database up to date; no drift between the local database and the schema.

**B. Implemented but not fully verified**
- Full click-through of every ERP / CRM form in the browser: this round browser-checked the changed screens and the role menus
  only; workflows above are verified at API level. Rehearse the demo script (N.4) in the browser before showing it.
- Real accounts `md@`, `nitija@`, `staff@`: not signed in by the assistant (temporary `rt-*` copies used); identities and
  authentication fields checked in the database.
- Marketing Executive in the browser (a temporary executive would appear as an 11th team card): API-verified only.
- IMAP mailbox sync: implemented, reports "not configured" without credentials (Ops-2).

**C. Missing or incomplete**
- No production host for the Express API and the two Vite websites (Ops-1); nothing of the CRM / ERP is deployed.
- V4 historical data import (domestic, corporate, attachments) awaits approval (G4 of section I); importer is tested with dry run.
- G4 (backup), G6 rest (amounts no module names), G9 (leads / attendance module): client decisions, unchanged.

**D. Client confirmation required** — consolidated in N.3.

**E. Production release prerequisites** — `VERCEL_DEPLOYMENT_GUIDE.md` §4 (Gate 1 backup / fingerprint / migration, Gate 2 merge,
Gate 3 deploy) and §6 (API host, persistent upload disk, same-site domains, API variables). Each gate needs the owner's approval.

### N.2 Milestones (different things — one does not imply the next)

| Milestone | Status | What is still needed |
|---|---|---|
| Ready for local internal testing | **Yes** | — |
| Ready for client demo (on the developer's machine, demo workspace) | **Yes, with the limitations listed in N.4** | Rehearse N.4 in the browser; use the demo workspace only |
| Ready for client acceptance | **No** | Decisions N.3 (at least 1–9), hosting, executive identities |
| Ready for production deployment | **No** | Hosting (Ops-1), Gate 1–3 approvals, production backup and migrations |

### N.3 Client decision list (one list; nothing here has been decided by the developer)

| # | Decision | Why it matters | Affected | Recommended option (only where existing requirements support one) | Blocks development? |
|---|---|---|---|---|---|
| 1 | Nitija versus Staff levels per module (OQ-15) | Current levels are assumptions | All modules | — | No (MD can change levels in Settings) |
| 2 | Contracts: MD + Nitija only? (V8-Q1, K1–K3) | Confidential documents | Contracts | Keep MD + Nitija (current, V8 text) | No |
| 3 | Refund authority: who creates, edits, approves, cancels (V8-Q2) | Money leaves the company | Domestic refunds | — | No |
| 4 | Credentials register: who views / adds / edits | Portal logins | Vault | — | No |
| 5 | `rec_admin` finance visibility (G1 / K1) | Conflicts with "only MD and Nitija handle finance" | ERP finance screens | Remove `erp.finance` from `rec_admin` (matches the written rule) — not done | No |
| 6 | Orders / candidates assigned to Staff | Needs new fields and ownership rules | Orders, candidates | — | No |
| 7 | A1 / A2: cancelled entries in totals; hard delete vs cancel; Clear All Finance; Clear Workspace; audit | Money figures and audit trail | Finance everywhere | — | No |
| 8 | Lowered levels and the workspace backup (G4); module for interview costs, order commercial terms, revenue trigger (G6 rest) | Admin export vs per-module limits | Settings, Interviews, Orders | — | No |
| 9 | Leads and attendance as matrix modules (G9) | Today governed by role permissions only | CRM / ERP leads, attendance | One "Marketing Leads" module, attendance left outside (`ROLE_PERMISSION_MATRIX.md` §10) | No |
| 10 | Domestic refund formula and government fees (D1–D6) | Text and formula disagree | Domestic | — | No |
| 11 | Warranty period and replacement rules (W1–W4) | Customer obligations | Warranty | — | No |
| 12 | Travel record master source (TK1–TK3) | Stage moves | Tickets | — | No |
| 13 | Corporate fee basis and replacement (C1–C4) | Fees | Corporate | — | No |
| 14 | Contract alert days and recipients (K3) | Reminders | Contracts, Tasks | — | No |
| 15 | Historical data import approval (G4 of section I) | Old records missing | Importer | — | No |
| 16 | Candidate stage rules and source of truth (P1) | Two apps move candidates differently | Candidates | — | No |
| 17 | May visit reports change company / contact details (P2) | Data ownership | CRM | — | No |
| 18 | Visiting cards visible to other executives (X1) | Privacy | CRM | — | No |
| 19 | Real identities for executive slots 1–5 and the placeholders 6–10 (X3) | Accounts | CRM Team | — | No |
| 20 | Hosting for the Express API and the two websites; domain plan (Ops-1) | Nothing of CRM / ERP can go live without it | Deployment | A long-running Node host with a persistent disk, websites and API under one domain (`VERCEL_DEPLOYMENT_GUIDE.md` §6) | **Yes, for production** |
| 21 | Authorised IMAP / Gmail mailbox (Ops-2) | E-mail CV import | CV intake | — | No (manual and file import work) |
| 22 | Office attendance versus visit attendance: confirm they are separate | Reports | CRM | Keep separate (current) | No |

### N.4 Client demonstration plan (demo workspace, fictional data only)

**Role guide (no passwords here; the owner signs in or hands over accounts in person):** Managing Director — Next.js app (all
modules, Roles & Access, Management Overview); Admin Manager (Nitija) — Next.js, ERP and CRM admin; Operations Staff — Next.js and
ERP operations (CRM refused); Marketing Admin — CRM oversight; Marketing Executive — CRM field work. No Marketing Admin account
exists in the local database today: create one for the demo, or show CRM oversight as Nitija.

**CRM script** (marketing executive, then admin): office check-in → check in at a company (new company) → check out with contact
met, remarks, outcome, requirement, follow-up "Call after 2 days" → upload a visiting card image → Follow-ups list shows it →
reschedule it, then complete it with an outcome and a next follow-up → send the lead to recruitment → admin: dashboard team
panel, Performance report and CSV. *Expected:* every step persists after a page reload; the reminder appears when a follow-up is
due (job runs every minute).

**ERP script** (Nitija; Staff for the operational parts): company → order → demand letter → CV intake by manual entry (no file)
→ CV intake from a file / `.eml` → CV submission to the company → interview with selection → candidate through the tracker steps in
order (Interview → Offer Letter → Medical → QVC → Visa → Residence Permit → Ticket → Arrival → Deployed) → candidate document
upload and a second version → a contract (or another V4 record) → ticket and arrival → payment received with receipt → expense →
reports export and the audit history. Then show Roles & Access: MD sets Staff "Orders" to View only → Staff sees the banner and
cannot change or convert; reset afterwards.

**Known limitations to say upfront:** local machine only (no hosting yet); IMAP sync not configured; executive slots 1–5 use
demo names and 6–10 are placeholders; the decisions in N.3 are open, so permission levels, refund rules, fee rules and warranty
periods shown are current assumptions; historical V4 data is not imported.

**Client acceptance checklist:** ☐ CRM script completed and persisted · ☐ ERP script completed and persisted · ☐ eight V4
modules opened and one record each · ☐ three roles shown, Staff refused by the CRM · ☐ a lowered level shown in the UI and
refused by the API · ☐ reports exported · ☐ decisions N.3 answered or accepted as open · ☐ hosting chosen · ☐ executive
identities supplied · ☐ data import approved or declined.

### N.5 Test evidence (this round)

See the final report of this round for exact counts; summary: API suite (separate test database) all passing including the new
`permission-gaps.test.ts` (G5–G8) and `crm-workflows.test.ts`; root unit suite including `tests/report-access.test.ts`;
typecheck, lint, ERP and CRM builds; live 120-check role script against the running servers; live G1–G8 check with standard and
lowered levels; browser checks of the changed screens. Not run: `test:db`, `test:v8` (they reset demo data), anything against
production.
