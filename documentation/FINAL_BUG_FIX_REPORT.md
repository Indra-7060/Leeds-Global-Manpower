# Final bug-fix report — release-readiness testing 2026-12-11

Branch `development`. All fixes below were reviewed and committed locally in `adf861b` ("Final CRM ERP testing and release
readiness fixes", on top of `010fb34`), with the owner's approval. Nothing was pushed, merged or deployed. All tests ran against the local MySQL (port 3307) in the **demo** workspace with
temporary `rt-*` accounts; the production site and database were not touched.

## Bugs found and fixed

### B1 — CRM follow-up "Cancel" did not ask for a reason (Low)
- **Steps:** CRM → Follow-ups → Upcoming → *Cancel* on any pending follow-up.
- **Expected:** the reason is required. The API stores it as the follow-up outcome, and the history shows it.
- **Actual:** the button cancelled immediately and stored the default outcome "Cancelled". No reason was ever captured.
- **Root cause:** `apps/crm/src/pages/FollowUps.jsx` posted `/follow-ups/:id/cancel` with no body. The server route already accepted `reason`.
- **Fix:**
  - the button now asks for the reason;
  - closing the prompt does nothing;
  - an empty or blank reason is refused with "Please give a reason for cancelling";
  - the trimmed reason is sent.
- **Regression:** the server behaviour (reason stored as outcome) is covered by `server/test/crm-workflows.test.ts`.
- **Retest (browser, executive account):**
  - a blank reason left the follow-up listed;
  - the reason "RT test: company asked us not to call" was stored as `outcome` on follow-up 4, status `CANCELLED` (checked in the database).

  **PASS.**

### B2 — ERP / CRM header ran off-screen on phones for MD and Nitija (Medium)
- **Steps:** sign in as MD or Nitija (the roles that can switch workspace) in the demo workspace; open any page at 375 px width.
- **Actual:**
  - every page was 116 px wider than the screen and scrolled sideways;
  - the app name, the workspace selector and the "Demo data" badge did not fit next to the logo, bell and menu.
- **Root cause:** in `apps/shared/layout.jsx` the header's right-hand group could not shrink:
  - the select had no maximum width;
  - the badge repeated what the selector already says.
- **Fix:**
  - on phones, the app name is hidden for users who can switch (the logo stays);
  - the badge is hidden for those users on phones (the selector already reads "Demo data");
  - the selector is capped at 8.5 rem on phones;
  - roles that cannot switch keep both name and badge.
- **Regression / retest:** iframe sweep of 37 ERP routes at 375 px: 0 overflow, 0 errors, 0 failed loads. Sweeps at 390 / 768 / 1024 / 1366 / 1920 px are in `FINAL_TEST_EXECUTION_REPORT.md` §7. **PASS.**

### B3 — A busy server, network blip or server error signed the user out (Medium)
- **Steps:**
  1. Signed in to the CRM; the API answered a token refresh with 429 "Too many requests". This was seen while a page sweep ran from the same machine.
  2. Normal navigation then sent the executive to the login page. Any half-filled form was lost.
- **Root cause:**
  - in `apps/shared/api.js`, `request()` treated *any* failed refresh as "session ended" and cleared the token;
  - in `apps/shared/auth.jsx`, the page-load refresh treated any failure as "not signed in".
  - In fact the refresh cookie was still valid (session 408 present and not revoked in the database).
- **Fix:**
  - `refresh()` retries a 429 / 5xx / dropped connection three times (1 s, 2 s, 4 s);
  - only a 401 / 403 from the refresh endpoint ends the session (`isSessionEnded`);
  - other failures are reported as an error and the user stays signed in;
  - on page load, a temporary failure shows "You are still signed in. Wait a moment and try again" with a *Try again* button instead of the login page.
  - Security is unchanged: a refused or revoked refresh cookie still signs the user out immediately.
- **Regression:** new `tests/api-client.test.ts` (6 tests):
  - 429 is retried and then succeeds;
  - persistent 429 keeps the token;
  - a network error keeps the token;
  - 401 ends the session with the usual message;
  - a normal refresh-and-retry still works;
  - only 401 / 403 count as session end.
- **Retest:**
  - after the fix, no sign-outs occurred during about 40 minutes of browser testing in one tab while another tab ran a throttled page sweep;
  - the sweep no longer triggered 429s, so the 429 path itself is proven by the unit tests above, not in the browser.

  **PASS** (unit-level for 429 / network).

### B4 — Tickets accepted an arrival date before the flight date (Medium, data integrity)
- **Steps:** ERP → Tickets & arrivals → *+ Add travel record* → candidate NP-1041, flight / departure 20 Dec 2026, arrival 19 Dec 2026 → Save.
- **Actual:** saved. The travel panel showed departure 20 Dec, arrival 19 Dec.
- **Root cause:** `server/src/routes/erp/tickets.ts` validated each date on its own but never compared them. The other V4 date pairs all check order: contract signed/expiry, warranty start/expiry, domestic arrival/handover.
- **Fix:**
  - the save route compares the effective departure (the new value, else the stored travel / candidate flight date) with the effective arrival;
  - it refuses arrival < departure with a field error: "Arrival date cannot be before the flight / departure date.";
  - this applies on create and on partial edits, and same-day arrival is allowed.
  - Listed for client confirmation as decision #26.
- **Regression:** new test in `server/test/tickets.test.ts`:
  - both dates reversed → 400;
  - same day → 201;
  - edit arrival only → 400;
  - edit departure only → 400;
  - valid edit → 200;
  - clearing → 200.
- **Retest:** see `FINAL_TEST_EXECUTION_REPORT.md` §4 (browser, after API restart).

### B5 — Lead title kept the old quantity after the visit report was corrected (Medium, data accuracy)
- **Steps:**
  1. CRM visit check-out with requirement "Mason × 110" and *Create a lead* → lead LD-1001 "110 × Mason".
  2. *Edit report*, correct the quantity to 10, save.
- **Actual:**
  - the requirement became 10, and the ERP order converted from it reads "10 × Mason";
  - the lead itself stayed "110 × Mason" in the CRM leads list, the ERP leads list and notifications.
- **Root cause:**
  - `server/src/routes/crm/visits.ts` builds the lead title from the requirements only when the lead is **created**;
  - the edit path replaced the requirement rows but never refreshed the title.
- **Fix:**
  - when a report edit replaces the requirements of a lead still with marketing, the title is regenerated, but only if it is still the generated one;
  - a title typed by hand on the lead is kept;
  - leads already with recruitment are frozen as before;
  - the title builder is now one shared helper (`leadTitle`) used by create and edit.
- **Regression:** new test in `server/test/crm-workflows.test.ts`:
  - 110 → corrected to 10 + 4 Helper → title "10 × Mason, 4 × Helper";
  - after a hand-typed title, a further report edit keeps it.
- **Retest:** see `FINAL_TEST_EXECUTION_REPORT.md` §3.
- **Note:** the test lead LD-1001 (demo, transferred) keeps its stale title. It was frozen with recruitment and was removed in the cleanup (`FINAL_TEST_EXECUTION_REPORT.md` §10; re-checked in the local
  database after the commit: no LD-1001, no lead conversion and no ORD-1006 remain).

## Problems found and *not* changed (documented)

| # | Finding | Why not changed | Where |
|---|---|---|---|
| N1 | Global API limit 600 requests/min **per client IP**. Behind one office NAT, all users share it | Operational setting; depends on user count and proxy setup | Client decision #23; runbook §6 |
| N2 | Nine-step tracker accepts a later step Done with earlier steps open; the stage never moves backwards | V4 behaviour; business rule needs the client | Decision #16 |
| N3 | Custom follow-up times are entered and shown in Qatar time whatever the device's time zone | Correct for Qatar-based staff | Decision #24 |
| N4 | Typing into the CRM quantity field after the default "1" gives e.g. "110" | Standard number-input behaviour (the user must select the 1 first); the value is shown before saving and can be edited | — |
| N5 | `.eml` CV import did not extract the passport number from the fictional test e-mail | The fictional number did not follow a passport format; real formats are unit-tested | — |
| N6 | Several actions use the browser's native confirm / prompt boxes | Functional; cosmetic polish | Decision #25 |
| N7 | `rec_admin` still has `erp.finance` | Access change needs the client | Decision #5 |

## Files changed in this round (in addition to the 37 files from the G1–G9 round)

| File | Change |
|---|---|
| `apps/crm/src/pages/FollowUps.jsx` | B1 |
| `apps/shared/layout.jsx` | B2 |
| `apps/shared/api.js` | B3 |
| `apps/shared/auth.jsx` | B3 |
| `tests/api-client.test.ts` (new) | B3 regression tests |
| `server/src/routes/erp/tickets.ts` | B4 |
| `server/test/tickets.test.ts` | B4 regression test |
| `server/src/routes/crm/visits.ts` | B5 |
| `server/test/crm-workflows.test.ts` | B5 regression test |
| `documentation/FINAL_*`, `PRODUCTION_*`, `CLIENT_DECISIONS_REQUIRED.md` (new) | Reports |
