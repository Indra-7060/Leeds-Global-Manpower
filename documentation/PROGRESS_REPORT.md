# Progress report – master execution (resume point)

Branch `development` only. Nothing pushed, merged or deployed; production database untouched.
Update this file at every milestone so work can resume without repeating completed steps.

## Completed and committed
| Commit | Content |
|---|---|
| `76c8255` | Priority 1 – receipts, expense edit/cancel, archive, ERP contacts, manual CV, admin attendance |
| `aa8a5b5` | Priority 2a – receipt scope, record-level file access, order finance fields, V4 receipt import, CV attachment |
| `2c07413` | Finance Step 1 – read-only cancelled / ERP agency-linked / allocated entries in Next.js (A1/A2-independent) |
| `d06a95a` | V4 modules foundation – additive migration `20261213000000_v4_modules_additive`, document owners, file access, permissions |

## On hold (client decisions A1 / A2 – do not change until answered)
- Cancelled entries in totals, dashboard balances, unallocated totals, reports and exports (Next.js).
- Hard-delete policy for money records; Clear All Finance; Clear Workspace.
- No receipt/payment DELETE endpoints are added to the new ERP modules for the same reason.

## In progress – eight V4 modules (Express API + ERP UI)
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

## Done since d06a95a (not yet committed)
- `server/src/lib/crypto.ts` – port of the Next.js AES-256-GCM crypto (same key derivation) for QIDs and contract files.
- `services/numbering.ts` `nextCode(..., pad)` for DW-001 / RF-001 style codes; test env gets a throw-away DATA_KEY and STORAGE_DIR.
- Document safety: `services/files.ts` `storeWithRecords()` – CRM visiting cards, ERP direct CV upload and e-mail CV import now
  store the file and its records in one transaction and remove the stored bytes on failure (previously a failure after the
  file was written left an orphan). Test: `server/test/documents-safety.test.ts` (3 passed); api / priority2a / unit 57 passed.
- Verified (already implemented, tested in `api.test.ts`): CRM→ERP conversion is idempotent (unique lead_conversions, 409 on
  repeat, concurrent conversions produce one order set), failures roll back and are recorded as FAILED with retry and event log;
  follow-up options 2 days / 1 week / 1–4 months / not available / custom are stored in the DB.

## Security review (existing routes)
A read-only review found 20 items. #2 (company visiting cards visible to other executives) is the agreed Priority 2a rule
and is kept (client question). The others (finance payment race, interview/lead money leaks, conversion and visit
double-submit races, cross-client links, delete guards, assignee validation, error-log exposure, user-list fields) are being fixed
with `server/test/security-fixes.test.ts`; candidate hard-delete guard done: refused while documents, allocations, warranty cases, CV submissions, interview entries or a travel record exist (`server/test/candidate-delete.test.ts`, 3 passed).

## Remaining after the modules
1. Dashboard widgets from each module's `/summary` endpoint (orchestrator owns Dashboard.jsx / dashboard.ts).
2. CRM review against requirements (reminder options, executive accounts, attendance vs visit check-in, reports/print) and CRM→ERP conversion/retry/idempotency.
3. Document management and security review across both apps; importer review (V4 domestic/corporate/attachments not imported – client question G4).
4. Full test suites (server, Next.js unit, test:db, test:v8, lint, typecheck), builds, browser verification of every module and regression of Priority 1 / 2a / Step 1.
5. Final report.

## Resume instructions
`git log --oneline -8` → find the last milestone above; module work notes are summarised here when each module lands.
