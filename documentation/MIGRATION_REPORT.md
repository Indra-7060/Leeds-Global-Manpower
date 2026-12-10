# Migration report

Two kinds of migration are covered: **database schema** changes and the **legacy browser data** (Marketing CRM V2 and Recruitment ERP V4 kept their data in the browser's localStorage).

## 1. Schema migrations
| Migration | Applied to local dev DB | Applied to `_test` DB | Applied to production |
|---|---|---|---|
| `20261210000000_crm_erp_shared_backend` | yes | yes (test setup) | **no** |
| `20261211000000_legacy_imports` | yes | yes (test setup) | **no** |

Both are additive only (verified: no `DROP`, `DELETE`, `TRUNCATE` or column type change). `prisma migrate diff` from the previous schema produces exactly the SQL in `20261211000000_legacy_imports`.

Before applying them to production (only with the owner's approval):
1. Take a provider backup / `mysqldump` of the production database.
2. Run `npm run db:migrate` with the production `DATABASE_URL` set only in that terminal.
3. Deploy the code that needs the new columns **after** the migration (old code keeps working with the new columns, new code does not work without them).

## 2. Legacy browser data → MySQL
Tool: `server/src/services/legacyImport.ts`, command `npm run import:legacy` (in `server/`).

### How to get the files from the old apps
| Old app | Where | File |
|---|---|---|
| Marketing CRM V2 | Backup → *Download full backup* | `leads_global_crm_v2_backup_<date>.json` |
| Marketing CRM V2 visiting cards (optional) | Backup → *Export visiting card files* | `visiting_cards_<date>.json` |
| Recruitment ERP V4 | Backup → download JSON | ERP V4 backup JSON (`lgm_erp_v4_data`) |

### Running it
```bash
cd server
# 1. dry run (nothing is written – shows what would be imported, warnings and skipped records)
npm run import:legacy -- --crm crm.json --cards cards.json --erp erp.json --as <admin username>
# 2. import into the DEMO workspace and check it in the websites
npm run import:legacy -- --crm crm.json --cards cards.json --erp erp.json --as <admin username> --apply
# 3. only when approved: the same into LIVE
npm run import:legacy -- … --workspace live --apply
```
Re-running is safe: every copied record is listed in `legacy_imports`, so a second run creates nothing new.

### Mapping
| Old record | New record | Notes |
|---|---|---|
| CRM company | `clients` (+ primary contact) | matched by name; an existing company is linked and **not changed** |
| CRM visit (`state: done`) | `visits` (+ contact, requirement, visiting card) | open visits (no check-out) are not imported; times are Qatar local time |
| CRM follow-up | `crm_follow_ups` | `call2d→DAYS_2`, `week→WEEK_1`, `month1..3→MONTH_1..3`, `call4m→MONTH_4`, `na→NOT_AVAILABLE`, `custom→CUSTOM`; old/done ones are not re-notified |
| CRM "Order Confirmed" handover | `crm_leads` | Sent → transfer PENDING, not sent → NOT_SENT |
| CRM executive `meN` | existing user with `executiveNo = N` | unmatched → importing admin, original name kept, warning shown |
| ERP lead | `crm_leads` | linked to the CRM lead with the same id when both files are imported |
| ERP company / order | `clients` / `orders` (`ORD-…`) | order status Open→New Order, In Progress→Agency Sourcing, Completed/Cancelled→Closed (old status kept in notes); interview mode and payers mapped; converted leads marked TRANSFERRED |
| ERP visa | `visa_quotas` | |
| ERP CV | `cv_intake_items` | file bytes were in IndexedDB, not in the backup: counted as "re-upload" |
| ERP candidate | `candidates` + `candidate_process` | nine-step tracker derived from V4 statuses and stage; `Withdrawn` → Rejected (warning); duplicates (same passport / name + company) are linked, not changed |
| ERP submission / interview | `cv_submissions` / `interviews` | "CV selection only" interviews are skipped (no interview took place) |
| ERP agency order / payment | `agency_orders` / `finance_entries` (Outgoing, Agency payment) | status from the paid total |
| ERP payment received (V4 `payments`) | `finance_entries` (Incoming, labour, category Other, note “V4 receipt”) | money received from clients/agents – company from the order or the V4 company; payer, method, reference kept |
| ERP expense | `finance_entries` (Outgoing) | expenses paid by someone other than Leads Global are **not** imported as company costs |

### Never imported (by design)
* Old user accounts and their SHA-256 password hashes — accounts are created in the Team page or with `npm run seed:crm`.
* CRM login sessions (they were logins, not attendance) and activity log lines.
* ERP V4 domestic / corporate / history / attachment lists (counted in the report).
* Sample records (`sample: true`) unless `--include-sample` is given.

### Verification
`server/test/legacy-import.test.ts` (6 tests, `_test` database): file-type check, dry run writes nothing, CRM import, ERP import incl. tracker/finance/lead link, idempotent re-run, tracker derivation. A CLI dry run against the `_test` database was also checked. **No real legacy backup has been imported anywhere**; that needs the client's files and approval.
