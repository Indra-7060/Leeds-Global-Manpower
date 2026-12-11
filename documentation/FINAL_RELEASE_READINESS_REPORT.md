# Final release-readiness report — Leeds Global Manpower CRM + Recruitment ERP (2026-12-11)

Branch `development`. The **50 files** reviewed in this round (37 from the G1–G9 round and 13 from this round) were committed
locally as `adf861b` ("Final CRM ERP testing and release readiness fixes"), with the owner's approval. `development` is now 3 commits
ahead of `origin/development` (`d434002`, `010fb34`, `adf861b`) and 19 ahead of `origin/main`. Nothing was pushed, merged or
deployed. The production site and database were not touched.

Details are in these companion documents:
- `FINAL_TEST_EXECUTION_REPORT.md`
- `FINAL_BUG_FIX_REPORT.md`
- `CLIENT_DECISIONS_REQUIRED.md`
- `PRODUCTION_MIGRATION_REVIEW.md`
- `PRODUCTION_DEPLOYMENT_RUNBOOK.md`

## 1. Milestones

| Milestone | Status | What is still needed |
|---|---|---|
| **LOCAL TESTING COMPLETE** | **Yes** | — |
| **CLIENT ACCEPTANCE READY** | **Not yet**: the software is demo-ready on the developer's machine (demo workspace) | Client decisions marked *Acceptance* (#1, #5, #7, #16, #23, and #15 if old data is needed on day 1); a rehearsed demo |
| **PRODUCTION DEPLOYMENT READY** | **No** | Hosting + domain (#20), real executive identities (#19), push of `development` / Gate 1–3 approvals, API host provisioning (runbook §4) |

## 2. Status classification

| Class | Items |
|---|---|
| **A. Fully verified** (browser + automated) | Login / logout / invalid login / direct URLs; role menus for MD, Nitija, Staff, Marketing Admin, Marketing Executive; office attendance and admin correction; visits with cards, report, validation; all follow-up options, reminder raised once, live bell; cancel with reason; leads, send, CRM → ERP conversion; CV intake (manual, `.eml`); duplicate checks; candidates, versioned documents, nine-step tracker; Tasks, Demand Letters, Warranty, Contracts (+ file versions), Tickets, Service Fees, Domestic; agency orders, payments, overpayment guard, cancel with reason; monthly tracker; file access per role / app / workspace; responsive layout at 375–1920 px (51 routes × 6 widths) |
| **B. Verified by automated tests, not clicked this round** | Session expiry, password change, revocation, lockout (avoided on shared accounts); Corporate records (form validation clicked); agencies and visa quotas; interviews and CV submissions; `.mbox` import; exports (status matrix live-checked) |
| **C. Partial** | IMAP mailbox sync (works, reports "not configured" without a mailbox, #21); historical import (dry-run tested only, #15) |
| **D. Broken** | **None open.** Five bugs found and fixed (B1–B5) |
| **E. Blocked by client decision** | 26 items in `CLIENT_DECISIONS_REQUIRED.md`; 2 block production (#19, #20) |
| **F. Blocked by infrastructure** | Hosting for the Express API + CRM / ERP websites, persistent upload disk, domain (#20) |
| **G. Missing and mandatory** | Production host and deployment of the CRM / ERP (nothing of it is live); real executive accounts |

## 3. Release checklist

| Item | Result |
|---|---|
| Automated API tests (361) | PASS |
| Unit tests (94) | PASS |
| Type checks, lint, builds | PASS |
| Live role matrix (120) / permission gaps / file access (9) | PASS |
| CRM browser end-to-end | PASS (B1, B3, B5 fixed) |
| ERP browser end-to-end incl. 8 V4 modules | PASS (B4 fixed); Corporate records: PARTIAL (form only in browser) |
| Responsive 375 / 390 / 768 / 1024 / 1366 / 1920 | PASS (B2 fixed) |
| Security: no auth / permission weakened, no secrets in diff | PASS |
| Data integrity guards | PASS |
| Session expiry / lockout in browser | NOT TESTED (API-tested) |
| Migrations safe (additive, no drift) | PASS (review); production apply: BLOCKED (approval) |
| Hosting / production deploy | BLOCKED (#20) |
| Executive identities | BLOCKED (#19) |
| Historical data import | BLOCKED (#15) |
| IMAP mailbox | BLOCKED (#21) |
| Test data cleanup | PASS |

## 4. Risks to note before go-live
1. **Request limit behind an office network (#23).** All staff share one IP address. Set `TRUST_PROXY` and review the limit. Since B3, hitting the limit no longer signs people out.
2. **Uploads on disk.** Visiting cards, CVs and documents need a persistent, backed-up volume on the API host.
3. **Two rule sets for money.** Express "cancel with reason" versus the older Next.js delete / clear actions (#7).
4. **Tracker may skip steps (#16).** The current behaviour is V4's; the client should confirm it.

## 5. Next steps needing the owner's approval (in order)
1. ~~Review the 50-file working tree, then approve **one local commit** on `development`.~~ **Done:** committed as `adf861b`
   (2026-12-11; 40 modified + 10 new files; not pushed).
2. Client decisions #19 and #20 (and the acceptance items).
3. Gate 1 (backup + migration), Gate 2 (merge), Gate 3 (Vercel deploy): `VERCEL_DEPLOYMENT_GUIDE.md` §4.
4. Provision the API host and deploy the CRM / ERP: `PRODUCTION_DEPLOYMENT_RUNBOOK.md` §4.
