# API documentation (shared CRM / ERP API — `server/`)

Base URLs: `/api/crm` (Marketing CRM website) and `/api/erp` (Recruitment ERP website). Health check: `GET /api/health`.
All bodies are JSON and validated with Zod; errors are `{ "error": "message", "details"?: … }` with 400 / 401 / 403 / 404 / 409 / 413 / 429.

## Authentication (both apps: `/api/{crm|erp}/auth`)
| Method | Path | Notes |
|---|---|---|
| POST | `/login` | `{identifier (username or e-mail), password}` → `{accessToken, user}`; sets the refresh cookie (`lg_rt_crm` / `lg_rt_erp`, httpOnly). Repeated wrong passwords lock the account for 15 minutes. Users without access to that website get 403. |
| POST | `/refresh` | rotates the refresh cookie, returns a new access token |
| POST | `/logout` | revokes the refresh session |
| GET | `/me` | current user + permissions |
| POST | `/change-password` | required at first sign-in for seeded accounts |
| POST | `/reset-password` | `{token, password}` with an admin-issued token |

Send `Authorization: Bearer <accessToken>`. Access tokens last 15 min (`ACCESS_TOKEN_TTL`). `md`/`nitija` may send `X-Workspace: demo|live`.

## Common (both apps)
`GET /notifications`, `POST /notifications/read`, `GET /files/:id` (only files the user may see).

## Users (both apps: `/users`) — manage needs `crm.users.manage` / `erp.users.manage`
`GET /`, `GET /roles`, `POST /`, `PUT /:id`, `POST /:id/reset-token`, `GET /me/profile`.

## Marketing CRM (`/api/crm`)
| Area | Endpoints |
|---|---|
| Reference lists | `GET /meta` (outcomes, purposes, industries, nationalities, follow-up types) |
| Attendance | `GET /attendance/today`, `POST /attendance/check-in`, `POST /attendance/check-out`, `GET /attendance`, admin `POST /attendance`, `PUT /attendance/:id` |
| Companies | `GET /companies` (`?format=csv`), `GET /companies/lookup`, `POST /companies`, `GET/PUT /companies/:id`, contacts `POST /companies/:id/contacts`, `PUT/DELETE /companies/:id/contacts/:contactId` |
| Visits | `GET /visits` (`?format=csv`), `GET /visits/current`, `POST /visits/check-in`, `POST /visits/:id/check-out`, `POST /visits` (record a past visit), `GET/PUT /visits/:id`, `POST /visits/:id/cancel`, `POST /visits/:id/cards` (visiting card upload, multipart) |
| Follow-ups | `GET /follow-ups/types`, `GET /follow-ups` (`?format=csv`), `GET /follow-ups/counts`, `POST /follow-ups`, `POST /follow-ups/:id/complete`, `/reschedule`, `/cancel` |
| Leads | `GET /leads` (`?format=csv`), `GET /leads/:id`, `POST /leads`, `PUT /leads/:id`, `POST /leads/:id/send` (`lead.send`), `DELETE /leads/:id` (only leads not sent, or returned by the ERP) |
| Reports | `GET /insights/dashboard`, `GET /insights/performance?from&to` (`?format=csv`; executives see only themselves) |

## Recruitment ERP (`/api/erp`)
| Step | Endpoints |
|---|---|
| Dashboard | `GET /dashboard` |
| 1–2 Visits & leads | `GET /leads/client-visits`, `GET /leads`, `GET /leads/:id`, `POST /leads/:id/convert` `{orders:[…], notes}`, `POST /leads/:id/retry`, `POST /leads/:id/return` `{reason}` (all `lead.convert`) |
| 3 Companies | `GET /companies`, `GET /companies/lookup`, `POST /companies`, `GET/PUT /companies/:id`, visa quotas `POST /companies/:id/visa-quotas`, `PUT/DELETE /companies/visa-quotas/:qid`, `GET /companies/visa-quotas/export` |
| 3 Orders | `GET /orders`, `GET /orders/meta`, `POST /orders`, `GET/PUT /orders/:id`, `DELETE /orders/:id` (ERP admin; refused while the order has candidates, CV submissions or agency orders: close it instead); agencies `GET/POST /agencies`, `PUT /agencies/:id` |
| 4 CVs | `GET /cv/intake`, `POST /cv/intake/files` (multipart), `POST /cv/intake/email` (paste an e-mail → extraction), `GET /cv/mailbox`, `POST /cv/mailbox/sync` (IMAP, only if configured), `PUT /cv/intake/:id`, `POST /cv/intake/:id/candidate`, `GET/POST /cv/submissions`, `PUT /cv/submissions/:id/items/:itemId` (client feedback) |
| 5 Interviews | `GET/POST /interviews`, `GET/PUT/DELETE /interviews/:id`, `POST /interviews/:id/candidates`, `PUT /interviews/:id/entries/:entryId` |
| 6 Money (`erp.finance`) | `GET /finance/meta`, `GET/POST /finance/agency-orders`, `GET/PUT /finance/agency-orders/:id`, `POST /finance/agency-orders/:id/payments`, `POST /finance/payments/:pid/cancel` `{reason}`, `GET/POST /finance/expenses`, `GET /finance/monthly?year=` (12-month tracker) |
| 7 Candidates | `GET /candidates` (`?format=csv`, `?step=`), `GET /candidates/meta`, `POST /candidates`, `GET/PUT /candidates/:id`, `PUT /candidates/:id/process` (nine-step tracker, only changed fields), `DELETE /candidates/:id` (`erp.delete`), documents `POST /candidates/:id/documents`, `PUT /candidates/:id/documents/:docId` |
| Documents | `GET /documents/expiring?days=` (passports and documents expiring soon) |

## Realtime (Socket.IO, same origin, path `/socket.io`)
Connect with `auth: { token: accessToken }`. Events: `visit:changed`, `attendance:changed`, `followup:changed`, `lead:changed`, `company:changed`, `order:changed`, `cv:changed`, `interview:changed`, `candidate:changed`, `finance:changed`, `notification`.

## Command-line tools (`server/`)
* `npm run seed:crm` — creates the ten executive slots (1–5 active, 6–10 inactive placeholders); never changes existing users.
* `npm run import:legacy -- …` — legacy browser-data import (dry run unless `--apply`), see `MIGRATION_REPORT.md`.

---

## Priority 1 manual functionality (added 2026-12-10, migration `20261212000000_manual_archive_cancel`)

All endpoints validate with Zod, check workspace, write `activity_log` (audit) and emit realtime events. Money rows are never deleted; companies/agencies are archived, never deleted.

### Recruitment ERP (`/api/erp`)
| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/finance/meta` | erp.finance | now also returns `receiptCategories` (Client visa charge, Refund, Other – existing categories only) |
| GET | `/finance/receipts?month=YYYY-MM` | erp.finance | payments received from clients (Incoming labour rows), cancelled rows included and flagged |
| POST | `/finance/receipts` | erp.finance | record a receipt: date, amount > 0, account, category, `clientId` and/or `orderId` (order must belong to the company) or `party` |
| PUT | `/finance/receipts/:id` | erp.finance | edit; refused (409) when cancelled or allocated; before → after written to history |
| POST | `/finance/receipts/:id/cancel` | erp.admin | `{ reason }` required; status CANCELLED + cancelledAt/By/Reason; excluded from all totals |
| PUT | `/finance/expenses/:id` | erp.finance | edit an expense (same rules) |
| POST | `/finance/expenses/:id/cancel` | erp.admin | cancel an expense with reason |
| GET | `/finance/entries/:id/history` | erp.finance | created / edited / cancelled history of one ledger row |
| POST | `/companies/:id/archive` · `/restore` | erp.admin | `{ reason }`; refused while open orders, leads awaiting transfer, visits in progress, open follow-ups or unpaid agency orders exist (`details.blockers`) |
| GET | `/companies?archived=1` | erp.access | archived companies only (default lists and `/lookup` exclude archived) |
| POST | `/companies/:id/contacts` | erp.access | add contact (first contact becomes primary) |
| PUT | `/companies/:id/contacts/:contactId` | erp.access | edit contact / make primary |
| DELETE | `/companies/:id/contacts/:contactId` | erp.admin | remove contact |
| GET | `/agencies?archived=1`, `/agencies/:id` | erp.access | archived list / agency detail |
| POST | `/agencies/:id/archive` · `/restore` | erp.admin | `{ reason }`; refused while open orders or unpaid agency orders use the agency |
| POST | `/cv/intake/manual` | erp.access | manual CV without a file: fullName required; duplicate passport (candidate or intake) → 409; saved as *Reviewed* |

Archived companies/agencies cannot receive new orders, agency orders, leads, visits or follow-ups (409).

### Marketing CRM (`/api/crm`)
| Method | Path | Permission | Purpose |
|---|---|---|---|
| POST | `/companies/:id/archive` · `/restore` | crm.admin | same rules as the ERP |
| GET | `/companies?archived=1` | crm.access | archived companies only |
| POST | `/attendance` | crm.admin | add a day: active marketing user, not in the future, one row per person per day (409 → correct instead), check-out after check-in, optional `reason` |
| PUT | `/attendance/:id` | crm.admin | correction; optional `reason`; before → after in history |
| DELETE | `/attendance/:id` | crm.admin | body `{ reason }` required; full deleted row kept in the history |
| GET | `/attendance/history?id=&from=&to=` | crm.admin | added / corrected / deleted history |

---

## Priority 2a (added 2026-12-10, no database migration)

### Client receipts scope (`/api/erp/finance`)
- `GET /finance/receipts`, `PUT /finance/receipts/:id`, `POST /finance/receipts/:id/cancel` and the monthly tracker's **Received** column cover only genuine client receipts: Incoming labour rows in a receipt category (Client visa charge, Refund, Other) with no agency order.
- Agency deposits ("Agency advance"), other incoming categories and agency-linked rows are not listed; edit/cancel through the receipts endpoints returns **409** (other category) or **404** (agency-linked). The dashboard's monthly "paid out / received" line is unchanged (all cash in/out).

### File access (`GET /api/{crm|erp}/files/:id`)
Record-level rule (`server/src/services/fileAccess.ts`), after the workspace check:
| Document owner | ERP | CRM admin | CRM executive |
|---|---|---|---|
| Candidate document | ✓ | ✗ | ✗ |
| CV intake file | ✓ | ✗ | ✗ |
| Order document | ✓ | ✗ | ✗ |
| Company document (not a visiting card) | ✓ | ✓ | ✓ |
| Visiting card of a CRM visit | ✗ | ✓ | own visit, uploader, or company card (unchanged) |
| File not attached to any record | ✗ | ✗ | ✗ |
The ERP company detail no longer lists marketing visiting cards.

### Order commercial fields (`/api/erp/orders`)
`ratePerHead`, `revenueTrigger`, `qvcFee`, `visaFee`, `qvcPayer`, `visaPayer` are finance-only (`erp.finance`): silently ignored on create/edit from other users and removed from create/list/detail/edit responses. Candidate detail omits `order.revenueTrigger` for non-finance users. Salary and food allowance stay visible (job-offer details).

### CV file attachment (`/api/erp/cv`)
| Method | Path | Purpose |
|---|---|---|
| POST | `/cv/intake/:id/file` (multipart `file`) | attach a CV file to an intake item (e.g. a manual entry) or replace it – the new file becomes the current version, earlier versions are kept; same file-type/size validation as all uploads; **409** once a candidate was created (use the candidate's "New version") |
| GET | `/cv/intake/:id/documents` | every version (newest first) with file, current flag, status, expiry, uploader |
`GET /cv/intake` returns the current file only (`documents[0]`). Creating a candidate copies **every** version with version, current flag, status, verification, expiry, note and uploader. Uploads are serialised per record (row lock) so versions stay unique, and stored bytes are removed if the database write fails. Audit: `CV_FILE_ATTACHED`, `CV_FILE_REPLACED`.

### V4 importer
V4 `payments` (money received) are imported as Incoming client receipts, category **Other**, note "V4 receipt" (payer, method, reference and notes kept; company from the order or the V4 company). Dry run stays the default; re-runs create nothing new.
