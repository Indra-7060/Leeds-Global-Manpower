# Testing report

Date: 2026-12-10 · Branch: `development` (local) · Machine: macOS, Node 24.13.1, MySQL 8.4 on 127.0.0.1:3307.
Databases used: local development database (`leeds_global_manpower`) and the dedicated test database (`leeds_global_manpower_test`). **No production system was used.**

## Automated checks (final run)
| Check | Command | Result |
|---|---|---|
| Next.js unit tests | `npm test` | **69 / 69 passed** (7 files) |
| Next.js lint | `npm run lint` | passed |
| Next.js typecheck | `npm run typecheck` | passed |
| Prisma schema | `npx prisma validate` | valid |
| Next.js production build | `npm run build` | passed (43 pages) |
| Next.js DB integration | `npm run test:db` | all checks passed (DEMO workspace, cleans up) |
| Next.js V8 DB checks | `npm run test:v8` | all checks passed |
| API typecheck | `cd server && npm run typecheck` | passed |
| API tests | `cd server && npm test` | **46 / 46 passed** (5 files: auth/CRM/ERP API, realtime, unit, workspace reset, legacy import) |
| CRM website build | `cd apps/crm && npm run build` | passed |
| ERP website build | `cd apps/erp && npm run build` | passed |
| Website lint (React + hooks rules) | eslint on `apps/crm/src`, `apps/erp/src`, `apps/shared` | 0 errors, 2 warnings (`jsx-key` on label/value pairs passed as data to `DL`, which sets its own keys — false positives) |

## API end-to-end flow (test database)
A scripted run against the API on the `_test` database with temporary test accounts (`rec_admin`, `rec_team`, `mkt_exec`): **76 / 76 checks passed**, covering CRM attendance → check-in → check-out with outcome, follow-up and lead → send to ERP → convert to orders → company/visa quota → CV intake (pasted e-mail extraction) → submission + client feedback → interview + results → candidate → nine-step tracker → agency order, partial payment (PARTLY_PAID), payment cancel → monthly tracker → CSV exports; plus permission checks (finance fields hidden for `rec_team`, executives limited to their own data, cross-app login refused).

## Browser checks (local websites against the test-database API)
* **ERP**: every route renders (dashboard, client visits, leads, companies, orders, CV intake, submissions, interviews, agency orders, monthly table, candidates, expiring documents, agencies, team). Lead conversion in the UI created two orders. The tracker saved, the stage moved forward to Pre-Medical and the QVC step was highlighted. Mobile width 375 px: no horizontal overflow.
* **CRM**: dashboard, visits, leads (shows the ERP conversion status), follow-ups, performance. A check-in at a new company and a check-out with outcome "Interested" and a 1-week follow-up were done through the UI.
* Console: only the expected 401 before sign-in.

## Legacy importer
`server/test/legacy-import.test.ts`, 6 tests: wrong-file rejection; dry run writes nothing; CRM V2 import (company linking without overwriting, visits with Qatar times, visiting card stored, follow-up mapping, executive mapping, handover lead); ERP V4 import (orders, lead linked and marked converted, candidates with derived nine-step tracker, Withdrawn → Rejected, CV intake, submission/interview results, agency order + payment, expenses paid by others skipped, visa quota); re-run creates nothing; tracker derivation. One importer bug was found and fixed by these tests: text such as "Provided" in a number field became 0 instead of being kept as text.

## Fixes made during this testing round
* Importer number parsing (above).
* Workspace reset in the Next.js app now also clears `legacy_imports` for that workspace (regression test extended).
* Toast helper in `@lgm/shared` used `useCallback` for an object; changed to `useMemo` (behaviour unchanged; verified by build and lint, not re-clicked in the browser).

## Not tested
* Anything on Vercel or the production database (not allowed during development).
* IMAP mailbox sync with a real mailbox (no mailbox configured).
* Import of real legacy backups (client files not provided).
* Load/performance testing.

## Test data clean-up
Temporary test accounts (`e2e-rec-admin`, `e2e-rec-team`, `e2e-mkt-exec`) and test records exist only in the `_test` database. The development database's DEMO workspace was left as `test:db` / `test:v8` found it.
