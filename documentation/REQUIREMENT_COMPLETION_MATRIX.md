# Requirement completion matrix

Status: **Done** = built and tested (automated and/or in the browser) · **Partial** = built, with a stated gap · **Not done** = not built (reason given).
"Tests" refers to `TESTING_REPORT.md`.

## Platform
| Requirement | Status | Evidence / note |
|---|---|---|
| React + Vite + Tailwind websites (CRM, ERP) | Done | `apps/crm`, `apps/erp`, builds pass |
| Express API + Socket.IO realtime | Done | `server/`, realtime test |
| MySQL 8.4 + Prisma, additive schema | Done | 2 additive migrations, no destructive SQL |
| JWT access + refresh cookies, Argon2, RBAC, Zod validation | Done | auth tests (lockout, per-app access, refresh rotation) |
| Separate demo / live data | Done | `workspace` on every business table |
| No secrets in code or Git | Done | `.env.example` placeholders only; `.env*` git-ignored |
| Existing Next.js app keeps working | Done | root unit tests, typecheck, lint, build, `test:db`, `test:v8` |

## Marketing CRM
| Requirement | Status | Evidence / note |
|---|---|---|
| 10 executive slots | Partial | slots 1–5 active ("Marketing Executive 1–5"), 6–10 inactive placeholders with no invented details. Real names/contacts of executives 1–5 are entered by an admin in the Team page (not in code). |
| Office attendance separate from visit check-in | Done | `crm_attendance`, Attendance page |
| Company visit check-in / check-out with GPS, person met, outcome, requirements | Done | API flow + browser test |
| Visiting card upload (content-checked) | Done | API test (PNG accepted, disguised file rejected) |
| Follow-up options: 2 days, 1 week, 1/2/3/4 months, not available, custom | Done | follow-up tests + browser (1-week follow-up created) |
| Leads sent to the ERP | Done | API flow, cross-app status shown in CRM |
| Reports: CSV export and print | Done | CSV on companies, visits, follow-ups, leads, performance; print on performance and visit detail |
| Dashboard and executive performance | Done | browser test |
| Notifications for due follow-ups | Done | reminder job + notifications endpoint |

## Recruitment ERP (client's workflow order)
| Step | Status | Evidence / note |
|---|---|---|
| 1 Client visits (from CRM) | Done | `/leads/client-visits` |
| 2 Lead → order conversion (company created or matched), retry, return to CRM | Done | API flow + browser (orders created from a lead) |
| 3 Companies, block visas, orders, agencies | Done | API flow + browser |
| 4 CV intake: upload, paste e-mail → extraction, optional IMAP mailbox, submissions with client feedback | Partial | built and tested with pasted e-mails and uploads; IMAP mailbox only works once the client provides mailbox settings (not configured) |
| 5 Interviews (online / direct) with per-candidate results | Done | API flow + browser |
| 6 Agency orders, payments (cancel, never delete), monthly 12-month cost tracker | Done | API flow (partial payment → PARTLY_PAID) + browser |
| 7 Candidates & documents, V4 nine-step tracker (Interview → Deployed) | Done | tracker tests + browser (stage moved forward, step highlighted) |
| Money fields hidden from users without finance permission | Done | API flow (rec_team) |
| Expiring documents list | Done | browser |

## Data migration
| Requirement | Status | Evidence / note |
|---|---|---|
| Import old CRM V2 / ERP V4 localStorage data | Partial | importer built and tested (6 tests, dry run by default, idempotent). Not run on real data: needs the client's backup files and approval. Files kept in the old browsers' IndexedDB (CVs, documents) cannot be exported by the old apps and must be re-uploaded. |

## Documentation
| Document | Status |
|---|---|
| PROJECT_AUDIT, PROJECT_ARCHITECTURE, DATABASE_DESIGN, API_DOCUMENTATION, MIGRATION_REPORT, TESTING_REPORT, REQUIREMENT_COMPLETION_MATRIX, GITHUB_WORKFLOW, LOCAL_SETUP_GUIDE, VERCEL_DEPLOYMENT_GUIDE | Done (`documentation/`) |

## Not done (deliberately, needs authorization or client input)
| Item | Reason |
|---|---|
| Sending real e-mails / WhatsApp | not authorized; no paid service connected |
| Hosting the API and the two websites | needs a Node host and the owner's decision (see Vercel guide) |
| Applying the new migrations to production, pushing `development`, merging, deploying | waiting for the owner's approval and Vercel review |
| Real names of executives 1–5, IMAP mailbox settings, real legacy backups | client to provide |
