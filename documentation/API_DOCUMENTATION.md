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
