# Progress report – master execution (resume point)

Branch `development` only. Nothing merged or deployed; production database untouched. `development` is pushed to GitHub only after the remediation round below (never `main`).
Update this file at every milestone so work can resume without repeating completed steps.

## Completed and committed
| Commit | Content |
|---|---|
| `76c8255` | Priority 1 – receipts, expense edit/cancel, archive, ERP contacts, manual CV, admin attendance |
| `aa8a5b5` | Priority 2a – receipt scope, record-level file access, order finance fields, V4 receipt import, CV attachment |
| `2c07413` | Finance Step 1 – read-only cancelled / ERP agency-linked / allocated entries in Next.js (A1/A2-independent) |
| `d06a95a` | V4 modules foundation – additive migration `20261213000000_v4_modules_additive`, document owners, file access, permissions |
| `0942cb4` | Eight V4 ERP modules, security-review fixes, atomic uploads, dashboard module tiles |
| `482ac24` | Service Fees finance-only notice; this report |
| (remediation commit) | Final audit (`FINAL_CLIENT_REQUIREMENTS_AUDIT.md`) and its remediation: H1–H3, M1–M10, Low items; `vercel.json` blocks `development` deployments; apps lint config |

## On hold (client decisions A1 / A2 – do not change until answered)
- Cancelled entries in totals, dashboard balances, unallocated totals, reports and exports (Next.js).
- Hard-delete policy for money records; Clear All Finance; Clear Workspace.
- No receipt/payment DELETE endpoints are added to the new ERP modules for the same reason.

## Eight V4 modules (Express API + ERP UI) – built, tested, browser-checked
Foundation in place (scaffold route files mounted in `server/src/routes/erp/index.ts`, pages routed in `apps/erp/src/main.jsx`,
nav sections 1 · Demand / 3 · Money / 4 · Processing / 5 · Domestic workers / 6 · Corporate / 7 · Control).

| Module | Route file | Pages | Tests | Status |
|---|---|---|---|---|
| Domestic Workers | `routes/erp/domestic.ts`, `services/domestic.ts` | Domestic, DomesticDetail (+ `components/DomesticForms.jsx`) | `test/domestic.test.ts` | built – 22/22 tests (D1–D6, A2, G1 open; refund formula UNVERIFIED) |
| Corporate Placements | `routes/erp/corporate.ts`, `services/corporate.ts` | CorporateVacancies, VacancyDetail, CorporatePlacements, PlacementDetail, PlacementFees (+ `components/CorporateForms.jsx`) | `test/corporate.test.ts` | built – 17/17 tests (C1–C4, A2 open) |
| Contracts | `routes/erp/contracts.ts`, `services/contractStore.ts` | Contracts, ContractDetail (+ `components/ContractParts.jsx`) | `test/contracts.test.ts` | built – 24/24 tests; storage byte-compatible with Next.js (K1–K3 open) |
| Warranty / Replacement | `routes/erp/warranty.ts`, `services/warranty.ts` | Warranty, WarrantyDetail (+ `components/WarrantyCommon.jsx`) | `test/warranty.test.ts` | built – 21/21 tests (W1–W4, OQ-8/21 open) |
| Demand Letters | `routes/erp/demandLetters.ts` | DemandLetters, DemandLetterDetail (+ sections on Company/Order detail) | `test/demandLetters.test.ts` | built – 21/21 tests (report: L1–L3 open) |
| Tickets (air travel) | `routes/erp/tickets.ts`, `services/travel.ts` | Tickets (+ `components/TravelPanel.jsx` on CandidateDetail) | `test/tickets.test.ts` | built – 23/23 tests (TK1–TK3 open; tracker not written) |
| Tasks | `routes/erp/tasks.ts`, `services/tasks.ts` | Tasks (+ `components/TaskForm.jsx`) | `test/tasks.test.ts` | built – 27/27 tests (T1–T3, V8-Q6 open) |
| Service Fees | `routes/erp/serviceFees.ts`, `services/serviceFees.ts` | ServiceFees, ServiceFeeTermDetail (+ `components/ServiceFeeForms.jsx`) | `test/serviceFees.test.ts` | built – 22/22 tests (S1–S3, V8-Q4/Q5, A2 open) |

## Other completed work in `0942cb4`
- `server/src/lib/crypto.ts` – port of the Next.js AES-256-GCM crypto (same key). Verified: a QID saved by the ERP is not stored in
  plain text and Next.js decrypts it; a contract file uploaded in the ERP is read, decrypted and checksum-verified by Next.js code.
- `services/numbering.ts` `nextCode(..., pad)` – codes continue the shared Next.js counters (DL-1004, DW-004, CT-1004, TK-1004 seen).
- Document safety: `services/files.ts` `storeWithRecords()` – visiting cards, direct CV upload and e-mail CV import store the file
  and its records atomically (no orphan files). `server/test/documents-safety.test.ts`.
- CRM→ERP conversion (already implemented) verified: idempotent, rollback to FAILED with retry and event log; now also claims the
  lead inside the transaction so a double-click after a failure cannot create two order sets.
- Security review (20 findings): 19 fixed (`server/test/security-fixes.test.ts`, `candidate-delete.test.ts`); #2 kept by design
  (company visiting cards are shared between executives – agreed in Priority 2a; client question X1 below).
- ERP dashboard "Modules" tiles from each module's `/summary` (money / contract tiles only with the permission).

## Remediation round (after the final audit)
Status per defect: `FINAL_CLIENT_REQUIREMENTS_AUDIT.md` section **M**. In short: H1–H3 and M1–M10 fixed with regression tests;
M11 documented (client decision P1); Low items fixed except attendance per-workspace (needs a migration), dashboard figures
(A1 hold), lead person-met phone (P3), mailbox-sync access (P4), upload streaming (Ops-1) and passport masking (client).
Note for deployment: every Next.js user signs in once after deploy (new session version); the API needs `NODE_ENV=production`,
`DATA_KEY`/`SESSION_SECRET` and `STORAGE_DRIVER` identical to the Next.js app, or it refuses to start.

## Release preparation — Next.js phase 1 (not executed)
Procedure and approval gates: `VERCEL_DEPLOYMENT_GUIDE.md` section 4; migration reference: `RELEASE_MIGRATIONS.md`; read-only
before/after check: `scripts/release/db-fingerprint.mts`. Rehearsed locally on a populated main-era database: all existing rows and
values unchanged, no drift, new code 101 + 121 PASS and current live code 76 + 95 PASS on the migrated schema. Clean `npm ci` +
build OK. Waiting for gate 1 (production backup, restore test, migration approval).

## Test results (remediation round)
| Suite | Result |
|---|---|
| Server (`cd server && npx vitest run`) | 20 files, 319/319 passed; `tsc --noEmit` clean |
| Next.js unit (`npx vitest run`) | 8 files, 74/74; typecheck and eslint clean |
| `test:db` / `test:v8` (fresh local test DB `lgm_nxcheck_test`, never the dev DB) | 101 PASS / 121 PASS, 0 FAIL |
| Builds / lint | Next.js build, CRM and ERP Vite builds OK; `apps` ESLint 0 problems |

## Test results (previous full run, `0942cb4`)
| Suite | Result |
|---|---|
| Server (`cd server && npx vitest run`) | 18 files, 295/295 passed; `tsc --noEmit` clean |
| Next.js unit (`npx vitest run`) | 8 files, 74/74 passed; `npm run typecheck` clean; `eslint` clean |
| `test:v8` / `test:db` (local dev DB, demo workspace) | 108 PASS / 76 PASS |
| Builds | Next.js 43 pages, CRM Vite, ERP Vite – all OK; app lint 0 errors (2 pre-existing warnings) |

## Browser verification (local only, temporary accounts removed afterwards)
- md: all 10 module pages load with the data Next.js created in the shared DB; dashboard Modules tiles; Demand letter DL-1004
  create → status change with confirmation → scanned letter v1 → replace v2 (v1 kept) → history; Domestic DW-004 with
  "handover before arrival" error, masked QID; Contract CT-1004 with "expiry before signed" error, encrypted v1 upload, ZIP
  download audited, history from both apps; agency orders / monthly / orders unchanged.
- rec_team: nav hides money, contracts, placement fees, team; contracts / placement fees / service fees show permission notices;
  domestic has no money tabs; dashboard has no money tiles; task assign only to self, no delete; TK-1004 linked to DL-1004
  shown "Overdue — escalate" then Done; corporate stage "Joined" without date refused with the Next.js message (cancelled).
- CRM executive: dashboard (attendance separate from visit check-in); company detail shows another executive's visit reduced.
- Test records left in the DEMO workspace: DL-1004, DW-004, CT-1004 (contracts are never deleted), TK-1004 – all titled "UI-V4…".

## Unresolved client questions (implemented part / blocked part)
| ID | Module | Question | Implemented | Blocked until answered |
|---|---|---|---|---|
| A1 | Finance | Do cancelled entries count in totals, dashboards, reports, exports? | Cancelled rows labelled and read-only (Step 1) | Totals / report / export policy |
| A2 | Finance | May money records ever be hard-deleted; Clear All Finance / Clear Workspace? | No new delete endpoints for receipts/payments | Delete, Clear All Finance, Clear Workspace changes |
| G1 | All | Express flat permissions vs Next.js role_access levels; does rec_admin see money and contracts? | rec_admin has finance, not contracts (as today) | Per-module levels |
| G2 | All | Which records may be hard-deleted vs archived? | Deletes only on records with no links/documents; archive elsewhere | Final delete policy |
| G3 | All | Retire the Next.js screens once the ERP pages are in use? | Both work on the same rows | Retirement plan |
| G4 | Importer | Import V4 domestic / corporate / attachments? | Importer reports them as not imported | Mapping (needs D2, D3, C1) |
| D1–D6 | Domestic | Worker vs sponsor-case model; guarantee start; legacy advance/balance; refund formula (text says "plus government fees", code subtracts them – UNVERIFIED); single ledger; categories | Next.js model, MD-only refund decision, nothing paid automatically | Formula confirmation, legacy data |
| C1–C4 | Corporate | Fee basis / multipliers; corporate candidates as full records; fee clock and replacement; company in both divisions; leaving "Joined" after receipts | Half / one / custom, joining-based clock | Other bases, replacement logic |
| K1–K3 | Contracts | Who may view/upload; agency agreements in library; alert days/recipients | md + nitija; 90/30/7 badges | rec_admin access, notifications, agency folders (schema) |
| W1–W4 | Warranty | Labour period (OQ-8 "illustrative" 3 months); replacement rules; domestic complaints; status list | Facts and links only | Any period/eligibility/cost rule |
| L1–L3 | Demand letters | Extra statuses / validity; structured quantities; letter↔order cardinality | Next.js statuses, free text, one optional order | Extended workflow |
| TK1–TK3 | Tickets | Confirm air tickets; master record (travel record vs nine-step tracker); ticket cost / payer | Travel record + flight date, tracker read-only | Tracker sync / stage change on arrival; cost fields (schema) |
| T1–T3 | Tasks | Escalation threshold/recipient (V8-Q6); extra statuses/auto tasks; e-mail/WhatsApp | 3-day escalate badge, in-app notification | Escalation notifications, auto-created tasks |
| S1–S3 | Service fees | Which "service fee" (V4 per-candidate vs V8 client charge); trigger mapping / once per order (V8-Q4/Q5); worker lines, tax, FX | V8 client service charge as Next.js | V4 fee payer column (schema), worker lines |
| X1 | CRM | Should executives see each other's company visiting cards (current agreed rule) | Shared, as agreed in Priority 2a | – |
| X2 | CRM | "Not available" follow-up = retry in 3 days (existing rule) – confirm | Implemented as before | – |
| P1 | Recruitment | Which candidate stage workflow is authoritative (Next.js lifecycle vs ERP forward-only machine)? | ERP machine stays restricted | Unifying the two |
| P2 | CRM | May a visit report change company details of another executive's company? | Fills empty fields only, audited | Overwrite rights |
| P3 | ERP | May the recruitment team see the person-met phone on a lead? | Shown as today | Hiding it |
| P4 | ERP | Who may run the CV mailbox sync? | All ERP users (as today), generic error | Restriction |
| Ops-1 / Ops-2 | Hosting | Host for the Express API + Vite sites; IMAP mailbox | – | Deployment of API/CRM/ERP; mailbox sync |
| X3 | CRM | Real names / contacts of executives 1–5 | 5 active slots + 5 inactive placeholders | Admin enters them in Team |

## Resume instructions
`git log --oneline -8` → the last milestone above. Everything listed is done; remaining work is only what the client questions
unblock. Module builder reports (endpoints, rules, choices) were summarised into the table above.
