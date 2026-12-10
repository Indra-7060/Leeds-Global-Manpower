# Database design

* Engine: MySQL 8.4 (local: 127.0.0.1:3307) or MariaDB; schema in `prisma/schema.prisma` (53 models).
* One database is shared by the Next.js app and the new API. Migrations live in `prisma/migrations/` and are applied with `npm run db:migrate` (`prisma migrate deploy`).
* Every business table has `workspace` (`demo` | `live`); unique codes are unique **per workspace** (e.g. `@@unique([workspace, code])`).

## Migrations
| Migration | Content | Destructive? |
|---|---|---|
| `20261105000000_init` … `20261109000000_stored_files` | existing Next.js app (already in production) | — |
| `20261210000000_crm_erp_shared_backend` | 17 new tables + new columns/indexes/foreign keys | **No**: no DROP, DELETE, TRUNCATE or column change; all new columns are nullable or defaulted |
| `20261211000000_legacy_imports` | 1 new table `legacy_imports` | **No**: CREATE TABLE only |

Neither new migration has been applied to the production database. Apply them only with approval, after a backup (see `VERCEL_DEPLOYMENT_GUIDE.md`).

## New tables (2026-12)
| Table | Purpose |
|---|---|
| `refresh_sessions` | hashed refresh tokens per website (rotation, logout, revoke) |
| `password_reset_tokens` | one-time admin-issued reset links (hashed) |
| `notifications` | in-app notifications (follow-up due, lead received, …) |
| `crm_attendance` | daily office attendance (separate from visit check-in) |
| `client_contacts` | people at a company (name, designation, phone, e-mail) |
| `crm_follow_ups` | follow-up schedule (`DAYS_2`, `WEEK_1`, `MONTH_1..4`, `NOT_AVAILABLE`, `CUSTOM`) |
| `crm_leads`, `crm_lead_requirements` | marketing lead (`LD-…`) and its trades/quantities |
| `lead_conversions`, `lead_transfer_events` | CRM → ERP transfer, conversion result and audit trail |
| `file_objects`, `documents` | stored files (content-checked) and their links to visits, candidates, orders… |
| `visa_quotas` | block visas per company/order |
| `cv_submissions`, `cv_submission_items` | CVs sent to a client and client feedback per CV |
| `candidate_process` | V4 nine-step tracker (date + status per step, `currentStep`) |
| `agency_orders` | manpower ordered from an agency (`AO-…`), payments are `finance_entries` |
| `legacy_imports` | trace of records copied from the old browser apps (makes the importer idempotent) |

## Columns added to existing tables (all optional/defaulted)
`users` (executiveNo, placeholder, mustChangePassword, …), `clients` (address, city, country, contacts owner, crmStatus, isRecruitmentClient …), `visits` (check-in/out time and GPS, person met, purpose, status …), `orders` (lead link, salary, allowances, interview mode, revenue trigger, fees …), `candidates` (phone, e-mail, nationality, DOB, passport expiry, CV link), `interviews`, `interview_entries`, `cv_intake_items`, `finance_entries` (agency order link, method, status), `travel_records`, `activity_log`, `candidate_stages`.

## Key relationships
```
Client 1─* ClientContact        Client 1─* Visit 1─* FollowUp
Visit 1─* LeadRequirement *─1 Lead 1─1 LeadConversion
Lead 1─* Order *─1 Client       Order 1─* Candidate 1─1 CandidateProcess
Order 1─* CvSubmission 1─* CvSubmissionItem *─1 Candidate
Interview 1─* InterviewEntry *─1 Candidate
Agency 1─* AgencyOrder 1─* FinanceEntry (payments)
FileObject 1─* Document → visit / candidate / order / client / CV
```

## Data safety
* Tests use a separate database whose name **must end in `_test`** (`server/test/testDb.ts` refuses anything else).
* Workspace reset in the Next.js app clears the new tables for the chosen workspace only (fixed in the cleanup commit).
* Secrets (database URL, JWT secret) are only in git-ignored `.env` files.
