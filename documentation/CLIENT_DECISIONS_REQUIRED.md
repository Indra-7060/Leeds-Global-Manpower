# Client decisions required — Leeds Global Manpower CRM + Recruitment ERP

> Prepared 2026-12-11 during the final release-readiness testing on branch `development` (changes since committed locally as `adf861b`).
> Nothing in this list has been decided by the developer. Where the system already behaves in a particular way, that behaviour is
> described as **current implementation**; it is not a confirmed business rule until the client says so.
> Source list: `FINAL_CLIENT_REQUIREMENTS_AUDIT.md` §N.3 (22 items) plus 4 items found during this round (#23–#26).

**How to read "Blocks"**: *Production* = the CRM / ERP cannot go live without it. *Acceptance* = the client should decide before
signing off, but development and demos continue. *No* = the current behaviour is safe to run with until decided.

## Summary

| # | Decision | Blocks |
|---|---|---|
| 20 | Hosting for the Express API + the two websites; domain plan | **Production** |
| 19 | Real identities for executive slots 1–5 and placeholders 6–10 | **Production** (CRM) |
| 1 | Nitija vs Staff levels per module | Acceptance |
| 5 | `rec_admin` finance visibility | Acceptance |
| 7 | Cancelled vs deleted money entries; Clear Finance / Clear Workspace | Acceptance |
| 16 | Candidate stage rules (tracker may skip steps) | Acceptance |
| 23 | Global API request limit behind an office network | Acceptance (ops) |
| 15 | Historical data import | Acceptance (if old data must be visible on day 1) |
| all others | — | No |

## Decisions

Each entry: **Current implementation · Risk · Recommendation · Alternatives · Blocks**.

### 1. Nitija versus Staff access level per module (OQ-15)
- **Current:** levels in the MD's *Roles & Access* matrix are assumptions; the MD can change them in Settings at any time.
- **Risk:** Staff may see or edit more (or less) than intended.
- **Recommendation:** MD walks through the matrix once with the developer and confirms each module.
- **Alternatives:** keep the current defaults; or lock Staff to view-only everywhere except CV intake and candidates.
- **Blocks:** Acceptance.

### 2. Contracts visible to MD + Nitija only (V8-Q1, K1–K3)
- **Current:** MD and Nitija only (matches the V8 text).
- **Risk:** low.
- **Recommendation:** keep it.
- **Alternatives:** give Staff view-only access to non-financial contracts.
- **Blocks:** No.

### 3. Domestic refund authority (V8-Q2)
- **Current:** creating, editing and cancelling a refund claim follows the Domestic module level; no separate approval step.
- **Risk:** money leaves the company without a second approval.
- **Recommendation:** client to name who creates and who approves.
- **Alternatives:** MD-only approval flag; or Nitija creates, MD approves.
- **Blocks:** No.

### 4. Credentials register (portal logins)
- **Current:** follows the module level set in the matrix.
- **Risk:** portal passwords are sensitive.
- **Recommendation:** MD + Nitija only.
- **Blocks:** No.

### 5. `rec_admin` finance visibility (G1 / K1)
- **Current:** the `rec_admin` role still carries `erp.finance`. This conflicts with the written rule "only MD and Nitija handle finance".
- **Risk:** a recruitment admin could see amounts.
- **Recommendation:** remove `erp.finance` from `rec_admin`. This matches the written rule but is **not done**, because it changes access.
- **Alternatives:** keep it and document it as intended.
- **Blocks:** Acceptance.

### 6. Orders / candidates assigned to individual Staff
- **Current:** no per-user assignment; everyone with the module level sees all records of the workspace.
- **Risk:** none for security; it is a workflow gap only.
- **Recommendation:** decide after go-live, based on usage.
- **Blocks:** No.

### 7. Money entries: cancelled vs deleted; "Clear All Finance" / "Clear Workspace" (A1 / A2)
- **Current (Express ERP):**
  - wrong payments are **cancelled with a reason, never deleted**, and cancelled rows are excluded from totals (verified in the browser on 2026-12-11);
  - the older Next.js screens still offer their original delete / clear actions.
- **Risk:** two different rules for the same money data, plus audit-trail loss if the Next.js clear actions are used.
- **Recommendation:** adopt "cancel with reason" everywhere and restrict the clear actions to the MD in the demo workspace only.
- **Alternatives:** keep the hard delete for the MD only, with an audit entry.
- **Blocks:** Acceptance.

### 8. Lowered levels vs workspace backup (G4); interview costs / order commercial terms / revenue trigger (G6 rest)
- **Current:** the admin export includes all modules regardless of the levels lowered by the MD.
- **Risk:** someone with a lowered level could still export data through the admin backup.
- **Recommendation:** restrict the backup to the MD.
- **Blocks:** No.

### 9. Leads and attendance as matrix modules (G9)
- **Current:** governed by role permissions, not the module matrix.
- **Recommendation:**
  - one "Marketing Leads" module;
  - attendance stays outside the matrix (`ROLE_PERMISSION_MATRIX.md` §10).
- **Blocks:** No.

### 10. Domestic refund formula and government fees (D1–D6)
- **Current:** the formula follows the V4 sheet; the text and the formula disagree in places.
- **Risk:** wrong refund amount.
- **Recommendation:** client supplies one worked example per case; the developer then adds it as an automated test.
- **Blocks:** No.

### 11. Warranty period and replacement rules (W1–W4)
- **Current:**
  - start and expiry dates are entered by hand;
  - expiry before start is refused (verified 2026-12-11);
  - expiry alerts at 30 days.
- **Recommendation:** client confirms the default period (e.g. 90 days labour, 2 years domestic) so it can be pre-filled.
- **Blocks:** No.

### 12. Travel record: master source (TK1–TK3)
- **Current:**
  - the flight date is stored on the candidate and on the travel record, kept in step;
  - the tracker's ticket date also updates it;
  - **new on 2026-12-11:** an arrival date before the flight date is refused.
- **Risk:** low.
- **Recommendation:** the tracker stays the source of truth for the stage; the travel record holds the flight details.
- **Blocks:** No.

### 13. Corporate fee basis and replacement (C1–C4)
- **Current:** fee entered per placement; replacement recorded manually.
- **Recommendation:** client confirms the fee basis (percentage of salary vs fixed).
- **Blocks:** No.

### 14. Contract alert days and recipients (K3)
- **Current:**
  - alerts at 90 / 30 / 7 days, shown in the Contract Library and Tasks (verified: "Within 30 days, 25 days left");
  - no e-mail.
- **Recommendation:** confirm the days and that in-app alerts are enough.
- **Blocks:** No.

### 15. Historical data import
- **Current:**
  - the importer is built and tested with a dry run only;
  - **no client data has been imported** (rule 11).
- **Risk:** old records are not visible after go-live.
- **Recommendation:**
  - client approves the import;
  - run it on a copy first, then in production after the Gate 1 backup.
- **Blocks:** Acceptance, if old records must be visible on day 1.

### 16. Candidate stage rules (P1)
- **Current:**
  - the nine-step tracker accepts any step marked Done, even with earlier steps open;
  - the stage shown is the furthest step and never moves backwards (V4 behaviour, verified in the browser on 2026-12-11: Medical Done with Interview open → stage Pre-Medical).
- **Risk:** a stage can be reached without its prerequisites, e.g. visa printed without a recorded medical.
- **Recommendation:** decide whether a step may be completed while an earlier step is open. Options:
  - (a) allowed (current);
  - (b) allowed with a warning;
  - (c) blocked.
- **Blocks:** Acceptance.

### 17. Visit report may change company / contact details (P2)
- **Current:** the executive's visit report adds contacts; company master data is edited on the company page.
- **Blocks:** No.

### 18. Visiting cards visible to other executives (X1)
- **Current:**
  - an executive sees only their own visits and cards;
  - the Marketing Admin and the MD see all (verified 2026-12-11: an executive opening their own visiting card → allowed; a candidate passport requested through the CRM → refused (403)).
- **Recommendation:** keep it.
- **Blocks:** No.

### 19. Real identities for executive slots 1–5 and placeholders 6–10 (X3)
- **Current:**
  - slots 1–5 are named "Marketing Executive 1–5" (demo names, active accounts);
  - slots 6–10 are placeholders that cannot sign in.
  - No identities were invented.
- **Risk:** the CRM cannot be used for real until real people are assigned.
- **Recommendation:** client sends name, e-mail / username and mobile for each executive. The MD or Marketing Admin then creates or renames the accounts and sets first-login passwords.
- **Blocks:** **Production** (CRM).

### 20. Hosting for the Express API and the two websites; domain plan (Ops-1)
- **Current:** only the Next.js site runs on Vercel. The Express API needs:
  - a long-running Node process (WebSockets, reminder job);
  - a persistent, backed-up disk for uploads.

  Vercel serverless functions cannot run it.
- **Recommendation:** one small VPS or a managed Node host (e.g. Render, Railway, Fly.io) with a persistent disk, behind one domain:
  - `crm.<domain>`, `erp.<domain>` and `api.<domain>`;
  - or one host with `/api` reverse-proxied.

  See `PRODUCTION_DEPLOYMENT_RUNBOOK.md`.
- **Alternatives:** the client's own server in the office (needs a backup plan and a public HTTPS endpoint).
- **Blocks:** **Production.**

### 21. Authorised IMAP / Gmail mailbox (Ops-2)
- **Current:** mailbox sync reports "not configured". Manual entry, file upload, `.eml` and `.mbox` import work.
- **Recommendation:** a dedicated CV mailbox with an app password.
- **Blocks:** No.

### 22. Office attendance vs visit attendance kept separate
- **Current:** separate. Office check-in / check-out on the Attendance page; visit check-in / check-out per visit.
- **Recommendation:** keep them separate.
- **Blocks:** No.

### 23. (new) API request limit per network address
- **Current:**
  - 600 API requests per minute per client IP address (`server/src/app.ts`);
  - the sign-in endpoints have their own stricter limit.
- **Risk:** behind one office internet connection every user shares one address. A busy office could hit the limit and get "Too many requests". This was seen during testing when a page sweep and a user shared one machine.

  Since the 2026-12-11 fix (B3), a "too many requests" answer no longer signs the user out; they see an error and can retry.
- **Recommendation:**
  - at deployment, set `TRUST_PROXY` correctly so the real client address is used;
  - confirm the expected number of simultaneous users, then raise the limit or key it per signed-in user.
- **Blocks:** Acceptance (operational setting, no business rule).

### 24. (new) Time zone for entered times
- **Current:** all CRM / ERP times are entered and shown in Qatar time (`APP_TIMEZONE`), whatever the device's own time zone. Verified on a browser set to India time.
- **Recommendation:** keep it, since all staff work in Qatar. Executives travelling abroad would still see Qatar times.
- **Blocks:** No.

### 25. (new) Confirmation dialogs
- **Current:** several actions use the browser's own confirm / prompt boxes (e.g. "Cancel this follow-up? Give the reason"). They work, but look plain and differ between browsers.
- **Recommendation:** replace them with in-app dialogs in a later polish round. No functional change.
- **Blocks:** No.

### 26. (new) Arrival date rule for tickets
- **Current (since 2026-12-11):** arrival before the flight date is refused. Same calendar day is allowed. This mirrors the other V4 date pairs (contract signed/expiry, warranty start/expiry, domestic arrival/handover).
- **Risk:** routes that cross the date line eastwards can arrive on an earlier calendar date. Qatar recruitment routes (South Asia, Africa, Philippines → Doha) do not.
- **Recommendation:** confirm. The check is one line in `server/src/routes/erp/tickets.ts` and can be removed if needed.
- **Blocks:** No.
