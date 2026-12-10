# V4 → Recruitment ERP: Module Migration Plan (eight mandatory modules)

Status: **plan only**. No code, schema or data was changed to write it.
Prepared: 2026-12-10, branch `development`.

## 0. Scope, sources and conventions

| Source | Path | What it holds |
|---|---|---|
| **V4** (old single-file app, localStorage) | `~/Desktop/leads /recruitment/Leads_Global_Recruitment_ERP_V4_0_Complete_Workflow.html` (750 lines) + `README_Recruitment_ERP_V4.txt` | The client's last working ERP |
| **Next.js "V8" app** | `src/app/(app)/…`, `src/lib/repo/*`, `src/lib/config.ts`, `src/lib/forms.ts`, `src/lib/forms-v8.ts`, `src/lib/domain/v8.ts`, `src/lib/access-config.ts` | Already implements all eight modules (roles md / nitija / staff) |
| **Prisma schema** | `prisma/schema.prisma` | One MySQL DB shared by all three layers |
| **Express API** | `server/src/routes/erp/*` (mounted in `server/src/routes/erp/index.ts`) | Back end of the new ERP; **none of the eight modules has routes yet** |
| **New ERP UI** | `apps/erp/src/main.jsx` (router + `nav` array), `apps/erp/src/pages/*`, `@lgm/shared` | **None of the eight modules has pages yet** |
| Requirement notes | `docs/02,05,07,08_*.md`, `ERP_Analysis_And_Documentation/MODULE_WISE_WORKFLOW.md`, `…/V6_VS_V8_7_COMPLETE_COMPARISON.md`, `…/DATA_DICTIONARY.md`, `documentation/MIGRATION_REPORT.md` | Assumptions (OQ-n, V8-Qn) and the separate "V8.7 / ERP_Final" design |

**Headline finding.** V4 is *thin* for these eight modules: only **Domestic** and **Corporate** exist as screens (both a one-form "add + list" page with no edit, delete or status), **Warranty** is a single date calculation, **Tickets** is a section of the candidate process (air tickets, not support tickets), **Contracts** and **Demand Letters** exist only as attachment *types*, **Service Fees** exists only as order-level fee fields, and **Tasks** does not exist (only computed dashboard reminders). The real business logic for all eight lives in the **Next.js V8 implementation** and its Prisma models, so the migration is mostly *Next.js → Express + new ERP UI*, using V4 only for field coverage and legacy-data import.

`server/src/services/legacyImport.ts:234` already counts V4 `domestic`, `corporate`, `attachments`, `history` as **not imported** (`documentation/MIGRATION_REPORT.md:60`).

### Conventions to reuse in every module (already present in the Express code)

| Concern | Existing helper / pattern |
|---|---|
| Auth & perms | `requireAuth('ERP')`, `requirePerm(...)`, `isErpAdmin`, `hasFinance` (`server/src/lib/auth.ts`); perms in `server/src/lib/roles.ts` (`erp.access`, `erp.admin`, `erp.finance`, `erp.delete`, `erp.users.manage`) |
| Validation | Zod helpers in `server/src/lib/validate.ts` (`reqStr`, `optStr`, `optDate`, `reqDate`, `optNum`, `reqInt`, `optId`, `parse`, `defined`) |
| Audit | `audit(req, ACTION, entity, entityId, text, {code, client, tx})` → `activity_log` (`server/src/services/audit.ts`). **Use the same `entity` strings as Next.js** (`domestic`, `vacancies`, `placements`, `contracts`, `warranties`, `demands`, `servicefees`, `refunds`, `tickets`, `tasks`) so history is unified |
| Numbering | `nextNumber` / `nextCode` (`server/src/services/numbering.ts`) on the shared `counters` table. **Must use the same counter `kind`s as Next.js** (see table below) |
| Realtime | `emitApp('ERP', '<entity>:changed', {id})` |
| Lists | `paging`, `paged`, `sendCsv` (`server/src/lib/http.ts`) |
| Money hiding | strip money fields when `!hasFinance(req.user)` (pattern in `routes/erp/orders.ts`, `interviews.ts`) |
| Archive | `archivedAt / archivedById / archiveReason` + blocker checks + `assertActive…` (`server/src/services/archive.ts`, migration `20261212000000_manual_archive_cancel`, uncommitted on this branch) |
| Delete | admin only (`isErpAdmin`), refuse when linked records exist (pattern: `DELETE /orders/:id`) |
| UI | `PageHeader`, `DataTable`, `Pager`, `Modal`, `Tabs`, `Input/Select/Textarea`, `useForm`, `useLoad`, `Badge`, `Stat`, `useToast` from `@lgm/shared`; confirmations are currently `window.confirm` (e.g. `OrderDetail.jsx:19`) |

Counter kinds and code formats used by Next.js (Express `nextCode` formats `PREFIX-n` from 1001, so three of these need a custom formatter):

| Record | Counter kind | Format | Note for Express |
|---|---|---|---|
| Demand letter | `demand` | `DL-1001` | `nextCode` works |
| Warranty case | `warranty` | `WR-101` (start 101) | call `nextCode(..., start = 101)` |
| Domestic case | `domestic` | `DW-001` (zero-padded 3) | needs padded formatter |
| Refund claim | `refund` | `RF-001` (zero-padded 3) | needs padded formatter |
| Contract | `contract` | `CT-1001` | ok |
| Task | `task` | `TK-1001` | ok |
| Vacancy / placement | `vacancy` / `placement` | `VC-1001` / `PL-1001` | ok |
| Service invoice | `serviceinv` | `SI-1001` | ok |
| Receipt (all receivables) | `receipt` | `RC-1001` | ok — shared by domestic, placement and service receipts |

### Role mapping (current state)

| Capability | Next.js (`src/lib/config.ts` `C.permissions` + `access-config.ts` module levels) | Express (`roles.ts`) |
|---|---|---|
| Money (fees, payments, balances, refunds, service charges) | `finance.view` = md, nitija | `erp.finance` = md, nitija, **rec_admin** |
| Contract library | `contracts.view/manage` = md, nitija (V8-Q1) | no equivalent perm |
| Refund approval | `refund.approve` = md only | no equivalent perm |
| Assign tasks to others / see all / delete tasks | `tasks.assign` = md, nitija | closest: `erp.admin` (md, nitija, rec_admin) |
| Per-module view/edit/full levels | `role_access` table, editable by MD | not used by Express |
| Delete | per-module level "full" (staff default "edit") | `isErpAdmin` / `erp.delete` |

---

## 1. Domestic Workers — size **L**

### V4 source
* Screen `domestic()` (L687), nav group "OTHER SERVICES" (`nav()` L249). Data list `data.domestic` (`LISTS` L173; seeded empty L196).
* Form (inline panel, create only via `addSimple(ev,'domestic')` L690):

| Field | Type | Rule |
|---|---|---|
| `sponsor` | text | required |
| `name` (worker name) | text | required |
| `nationality` | text | — |
| `category` | select Maid / Cook / Driver / Gardener / Other (default Maid) | — |
| `deploymentDate` | date | — |
| `advance` (QAR) | number, default 0 | finance only in list |
| `balance` (QAR) | number, default 0 (typed, **not calculated**) | finance only in list |
| `notes` (Remarks) | text | — |

* List columns: Sponsor, Worker, Nationality, Category, Deployment, **Warranty end** = `warranty(deploymentDate)` (L688: deployment + 9 calendar months), Documents (`docButton('domestic', id)` → Document Centre), Advance/Balance only if `safeFinance()` (md or nitija, L155).
* No edit, no delete, no status/workflow, no validation beyond `required`. `audit('domestic record added')`. CSV export `exportSimple('domestic')` (L721) drops `advance`, `balance` for non-finance roles. Attachment type "Domestic Contract" (L134).

### Existing Next.js implementation
| Page | Purpose |
|---|---|
| `/domestic` (`domestic/page.tsx`) | Sponsor cases list, status flow, "next step", edit, delete, fee-agreement button (finance), balance column (finance) |
| `/domestic/payments` (`requirePermission('finance.view')`) | Fee agreement per case, receipt/refund ledger |
| `/domestic/warranty` | 9-month guarantee windows; refund calculator, refund claims, MD decision |
| `/domestic/reports` | xlsx reports (Sponsor Cases, Domestic Warranty, Balances*, Collections*, Refund Claims*, Contract Expiry) |

Mutations: `saveDomestic`, `deleteSimple('domestic')`, `advanceStatus('domestic')` (`repo/mutations-more.ts`); `saveDomAccount`, `saveDomPayment`, `saveRefund`, `decideRefund`, `deleteV8` (`repo/mutations-v8.ts`). Rules:
* Sponsor is an **individual** (no company/CR/PO fields). QID stored **encrypted** (`encryptText`, `src/lib/crypto.ts`, key `DATA_KEY`/`SESSION_SECRET`), only last 4 kept (`qidLast`) and shown masked.
* Statuses `C.domesticStatuses`: Customer Enquiry → Worker Profiles → Client Selection → Approved Contract → Regulated Payment → Visa & Travel → Arrival / Handover → Guarantee / Complaints (advance one step at a time).
* Handover cannot precede arrival. Guarantee = handover + `refundRule.totalMonths` (9) (`warrantyWindow`, V8-Q3), "Expiring soon" ≤ 30 days.
* Balance = agreedFee − incoming payments (`domesticBalance`); refunds paid never reduce what is owed. Incoming payment requires a fee agreement; Outgoing only as "Refund paid"; incoming payments get `RC-` receipt numbers.
* Refund estimate (`refundEstimate`): months < 3 → fee − gov fees; months 3–8 → fee × (1 − 0.15 × (m − 3)) − gov fees; ≥ 9 → 0; reason "Other / disputed" → no number. Rule marked **UNVERIFIED** in config. Only MD decides (note required); decided claims cannot be edited/deleted; nothing is paid automatically.
* Case delete refused if it has a fee agreement, payments, refunds or contracts.

### Prisma models
* `DomesticCase` (`domestic_cases`): `code`, `customer` (sponsor name), `origin` (worker nationality), `status`, `nextAction`, `sponsorType`, `qidCipher`, `qidLast`, `mobile`, `address`, `category`, `arrivalDate`, `handoverDate`, `handoverNote`, `createdAt`; relations `account`, `payments`, `refunds`, `contracts`.
* `DomesticAccount` (`domestic_accounts`, 1:1): `agreedFee`, `govFees`, `notes`.
* `ReceivablePayment` (`receivable_payments`): `direction`, `date`, `amount`, `currency`, `account`, `category`, `receiptNo`, `reference`, `note`, `domesticCaseId` (one of three FKs).
* `RefundClaim` (`refund_claims`): `code`, `caseId`, `monthsServed`, `reason`, `evidence`, `feePaid`, `govFees`, `estimate`, `ruleVersion`, `status`, `requestedById`, `decidedById`, `decidedAt`, `decisionNote`.
* Also `FinanceEntry.division = 'domestic'` (V6 ledger, category "Domestic customer payment", default account QIIB).

V4 coverage and **gaps** (additive, nullable only):

| V4 field | Existing column | Gap |
|---|---|---|
| sponsor | `customer` | — |
| name (worker) | **none** | `domestic_cases.workerName VARCHAR(160) NULL` (+ optional `workerPassport VARCHAR(30) NULL`) |
| nationality | `origin` | — |
| category | `category` (V8 list differs: Housemaid, Cook, Family Driver, Gardener, Nanny, Caregiver, Housekeeper, Other) | value mapping Maid→Housemaid, Driver→Family Driver on import |
| deploymentDate | `arrivalDate` / `handoverDate` | which one? (question D2) |
| advance / balance | `DomesticAccount` + `ReceivablePayment(category 'Advance')` | legacy import rule (question D3) |
| notes | `nextAction` / `handoverNote` | `domestic_cases.notes TEXT NULL` |
| documents | — | `documents.domesticCaseId INT NULL` (FK, cascade) so the new ERP `Document`/`FileObject` store can hold sponsor files |
| audit fields | — | `updatedAt DATETIME NULL`, `createdById INT NULL`, `archivedAt`, `archivedById`, `archiveReason` (same as clients) |

### Dependencies
Users (createdBy, decidedBy), Finance (`receivable_payments`; `finance_entries` division `domestic`), Contracts (domestic contracts by sponsor), Warranty (see §4), file storage (Documents), crypto key shared with Next.js. **Not** Companies (sponsor is never a company). Candidates/Orders/Agency orders: no link today.

### Mapping to new ERP
Endpoints (`/api/erp/domestic`, router `routes/erp/domestic.ts`):

| Method & path | Perm | Notes |
|---|---|---|
| `GET /domestic` (`q`, `status`, `category`, `page`, `format=csv`) | `erp.access` | balance column only if `erp.finance` |
| `GET /domestic/meta` | `erp.access` | statuses, sponsor types, categories (+ `ListItem` kind `domesticCategory`) |
| `POST /domestic`, `PUT /domestic/:id` | `erp.access` | QID encrypt with the **same** algorithm/key as `src/lib/crypto.ts` (port it to `server/src/lib/crypto.ts`) |
| `GET /domestic/:id` | `erp.access` | case + guarantee window + documents; money parts only with `erp.finance` |
| `POST /domestic/:id/advance` / `PUT /domestic/:id/status` | `erp.access` | one-step workflow, audit "A → B" |
| `POST /domestic/:id/archive` / `/restore` | `erp.admin` | reason required |
| `DELETE /domestic/:id` | `erp.admin` | refuse if account/payments/refunds/contracts exist |
| `PUT /domestic/:id/account` | `erp.finance` | fee agreement upsert |
| `GET/POST /domestic/:id/payments`, `PUT /domestic/payments/:pid`, `DELETE …` (or cancel) | `erp.finance` | RC- receipt for Incoming |
| `GET /domestic/guarantees` | `erp.access` | windows, expiring ≤ 30 d |
| `GET/POST /domestic/refunds`, `PUT /domestic/refunds/:id` | `erp.finance` | estimate server-side |
| `POST /domestic/refunds/:id/decision` | **md only** (new perm `erp.refund.approve`) | note required |

Pages: `Domestic.jsx` (list + filters + stats + create/edit modal), `DomesticDetail.jsx` (tabs: Overview, Guarantee, Payments*, Refunds*, Contracts*, Documents, History), `DomesticPayments.jsx`* (ledger). Status change via "Next step" button with confirm; archive with reason modal; delete (admin) with confirm. Nav: new section "5 · Domestic" (Domestic sponsors; Sponsor payments*). Dashboard: sponsor cases, guarantees expiring, pending refund decisions*, domestic balance due*. (* = `erp.finance`)

### Conflicts / unclear
* V4 is "worker-centric" (one row per worker, sponsor as text); Next.js is "sponsor-case-centric" with **no worker name**. The V8.7 design (`MODULE_WISE_WORKFLOW.md` §B) has separate Sponsor, Worker Requirement and Worker records with 15 domestic stages — a third model.
* V4 warranty starts at **deployment**; Next.js at **handover** (V8-Q3, assumption).
* V4 typed balance vs Next.js calculated balance.
* Two domestic money ledgers exist: `finance_entries` (division `domestic`) and `receivable_payments` — not reconciled.
* Refund formula is unverified by a legal reviewer; doc `docs/08` V8-Q7 says "plus government fees" while code *subtracts* them.

---

## 2. Corporate Placements — size **L**

### V4 source
* Screen `corporate()` (L689), create only via `addSimple(ev,'corporate')`.

| Field | Type | Rule |
|---|---|---|
| `company` | text (free text, **not** linked to `companies`) | required |
| `candidate` | text | required |
| `position` | text | — |
| `salary` (basic QAR) | number, default 0 | finance only |
| `multiplier` (fee multiplier) | number, step 0.1, default 1 | finance only |
| `joiningDate` | date | — |
| `dueMonths` | select 1 / 3 (default 1) | — |
| `notes` | text | — |

* Calculation: **Fee = salary × multiplier**; list shows "Payment terms: N months". No invoice, receipts, status or due date. Documents via `docButton('corporate')`; attachment type "Corporate Contract". CSV hides `salary`, `multiplier` for non-finance.

### Existing Next.js implementation
| Page | Purpose |
|---|---|
| `/corporate` | Corporate companies (Client `segment` Corporate/Both) + vacancies; create/edit/delete |
| `/corporate/candidates` | Placements (local/overseas); "Set fee" (finance) |
| `/corporate/fees` (`finance.view`) | Fee summary: accrued / invoiced / due / collected / outstanding / status; receipts; calculator |
| `/corporate/reports` | xlsx: Vacancies, Placements, Placement Fees*, Receipts Ledger* |

Mutations (`repo/mutations-v8.ts`): `saveVacancy` (company must not be Blue-Collar), `savePlacement` (stage "Joined" ⇔ joining date), `savePlacementFee` (basis half/one/custom; credit ≤ fee), `savePlacementPayment` (no receipt before joining; amount ≤ outstanding; RC- receipt), `deleteV8`. Status logic `placementFeeSummary` (Awaiting joining, Not yet due, Due today, Overdue, Partial, Partial — overdue, Paid, Credited in full); due = joining + 1 or 3 calendar months.

### Prisma models
* `CorporateVacancy` (`corporate_vacancies`): `code`, `clientId`→Client, `title`, `category`, `quantity`, `source` (Local Qatar/Overseas/Both), `status` (Open/Filled/Closed), `notes`.
* `CorporatePlacement` (`corporate_placements`): `code`, `vacancyId`, `candidateName` (text), `source`, `country`, `stage` (Shortlisted, Interview, Offer, Joined, Cancelled, Replaced), `offerDate`, `joiningDate`, `notes`.
* `PlacementFee` (`placement_fees`, 1:1 placement): `basicSalary`, `basis`, `feeAmount`, `dueMonths`, `invoiceNo`, `invoiceDate`, `creditNote`, `creditReason`, `note`; receipts in `ReceivablePayment.placementFeeId`.
* `Client.segment` = Blue-Collar | Corporate | Both.

V4 coverage and gaps:

| V4 field | Existing | Gap |
|---|---|---|
| company (text) | `CorporateVacancy.clientId` | import must match/create Client with segment Corporate |
| candidate | `candidateName` | optional `candidateId INT NULL` only if corporate candidates should become `Candidate` rows (question C2); `phone`, `email`, `passportOrQid` NULL columns if wanted |
| position | `CorporateVacancy.title` | V4 has no vacancy → import creates one vacancy per company+position |
| salary, multiplier | `basicSalary`, `basis` (half/one/custom) | multiplier ≠ 0.5/1 → `custom` with computed amount |
| joiningDate, dueMonths | `joiningDate`, `dueMonths` | — |
| documents | — | `documents.placementId INT NULL` (and/or `vacancyId`) |
| audit/archive | — | `updatedAt`, `archivedAt/ById/Reason` on vacancies and placements |

### Dependencies
Companies (Client with segment Corporate/Both), Users, Finance (`receivable_payments`, category "Placement fee"), Contracts (division `corporate`), Documents. **Express `routes/erp/companies.ts` filters `segment: { not: 'Corporate' }` in list and `/lookup`**, so corporate-only companies are invisible in the new ERP today.

### Mapping to new ERP
| Method & path | Perm |
|---|---|
| `GET /corporate/companies` (segment Corporate/Both), `POST` (creates Client segment Corporate) | `erp.access` |
| `GET/POST /corporate/vacancies`, `GET/PUT /corporate/vacancies/:id`, archive/restore (`erp.admin`), `DELETE` (`erp.admin`, refuse if placements) | `erp.access` |
| `GET/POST /corporate/placements`, `GET/PUT /corporate/placements/:id`, `PUT /:id/stage`, `DELETE` (`erp.admin`, refuse if fee/receipts) | `erp.access` |
| `PUT /corporate/placements/:id/fee`, `GET /corporate/fees`, `POST /corporate/fees/:id/receipts`, receipt cancel | `erp.finance` |
| `GET /corporate/fees/export` (csv) | `erp.finance` |

Pages: `CorporateVacancies.jsx` (+ detail with placements), `CorporatePlacements.jsx`, `PlacementFees.jsx`*; modals for vacancy, placement, fee*, receipt*; stage change with "Joined requires joining date". Nav section "6 · Corporate". Dashboard: open vacancies, joined this month, overdue fees*, outstanding*.

### Conflicts / unclear
* V4 multiplier is free (e.g. 1.5); Next.js limits to 0.5 / 1 / custom.
* V4 has no vacancy concept; Next.js requires a vacancy before a placement.
* Fee trigger: Next.js = confirmed joining; signed agreements may differ ("note any exception").
* Replacement/guarantee for corporate placements: stage "Replaced" exists but no rule or link to the replacement.

---

## 3. Contracts — size **L** (encrypted file storage)

### V4 source
**Absent as a module.** Only attachment *types* in `attachmentTypes` (L134): "Company Agreement", "Agency Agreement", "Domestic Contract", "Corporate Contract", "Quotation", "Purchase Order". Attachments (`data.attachments`: `scope`, `ref`, `type`, `name`, `date`, `note`; file in IndexedDB `lgm_v3_docs`) via `attachmentCentre()` / `uploadAttachment()` (L699–702). No metadata (dates, expiry), no versions.

### Existing Next.js implementation
* `/contracts` (`requirePermission('contracts.view')`): division tabs (all / labour / domestic / corporate), Active/Archived tabs, expiry bands (Expired, ≤ 7, ≤ 30, ≤ 90 days via `expiryBand`, `C.v8.contractAlertDays`), metrics, per-version download, per-folder ZIP, upload new version, archive/restore, edit.
* `saveContract` (`repo/mutations-v8.ts`): perm `contracts.manage`; domestic ⇒ sponsor case required and no company; other divisions ⇒ company required, no sponsor; expiry ≥ signed date.
* `repo/contracts.ts` + `/api/contracts/upload|download|zip`: every upload is a **new version** (never overwritten), **AES-256-GCM encrypted** (`DATA_KEY`), stored on disk (`STORAGE_DIR`) or DB (`stored_files`, Vercel), SHA-256 verified on download, allowed extensions `pdf, docx, doc, jpg, jpeg, png, xlsx`, max 15 MB (4 MB on Vercel), every download/ZIP audited. Contracts are **never deleted**, only archived.

### Prisma models
* `Contract` (`contracts`): `code`, `division` (labour/domestic/corporate), `clientId?`, `domesticCaseId?`, `title`, `agreementType`, `signedDate`, `effectiveDate`, `expiryDate`, `orderId?`, `billingTerms`, `warrantyTerms`, `notes`, `archivedAt`, `createdAt`.
* `ContractVersion` (`contract_versions`): `contractId`, `version`, `filename`, `mime`, `size`, `sha256`, `storageKey`, `note`, `uploadedById`, `uploadedAt`.
* `StoredFile` (`stored_files`) for the DB driver.

Gaps (additive): `contracts.updatedAt NULL`, `archivedById INT NULL`, `archiveReason VARCHAR(190) NULL`, `createdById INT NULL`; `agencyId INT NULL` **only if** agency agreements belong in the library (question K2); `renewalOfId INT NULL` if renewals must be chained (question).

### Dependencies
Companies, Domestic cases, Orders, Users, audit, **Next.js crypto + storage driver** (Express `services/storage.ts` stores plain files under `UPLOAD_DIR`; it cannot read encrypted contract versions without porting `decryptBuffer`).

### Mapping to new ERP
| Method & path | Perm |
|---|---|
| `GET /contracts?division=&archived=&band=&q=` | `erp.contracts.view` (new; default md, nitija — mirror V8-Q1) |
| `GET /contracts/:id` | same |
| `POST /contracts`, `PUT /contracts/:id` | `erp.contracts.manage` (new) |
| `POST /contracts/:id/versions` (multipart) | `erp.contracts.manage` |
| `GET /contracts/versions/:vid/download`, `GET /contracts/zip?client=|case=|division=` | `erp.contracts.view` (audited) |
| `POST /contracts/:id/archive` / `restore` | `erp.admin` + contracts perm; reason required |
| (no DELETE — keep Next.js rule) | — |

Pages: `Contracts.jsx` (tabs by division, expiry badges, archived toggle), `ContractDetail.jsx` (metadata, version list, upload, download, ZIP, history). Nav "7 · Control". Dashboard: contracts expiring 90/30/7, expired.

### Conflicts / unclear
* Visibility: Next.js restricts to md + nitija (assumption V8-Q1); Express `rec_admin` has no rule yet.
* Two document systems: `contract_versions` (encrypted) vs `documents`/`file_objects` (new ERP, unencrypted). Decide whether contracts stay separate.
* No virus scanning (hook only).

---

## 4. Warranty / Replacement — size **M**

### V4 source
* Only `warranty(d)` (L688): deployment date + **9 calendar months**, shown in the Domestic list. No warranty for labour or corporate, no cases, no replacements. Attachment type "Warranty Claim" (L134). Order field `contractYears` is unrelated (employment contract length).

### Existing Next.js implementation
* `/warranty` (`warranty/page.tsx`): cases list with filters (division, status), "next step", edit, delete, expiry pill (Expired / ≤ `warrantyAlertDays` 30).
* `saveWarranty` (`repo/mutations-more.ts`): `warrantyExpiry()` (`domain/rules.ts`) = start + `C.warrantyMonths` (Labour 3, "illustrative", OQ-8; Domestic **none** — manual), expiry ≥ start; client is a registered company **or** free-text label (household); candidate optional (by code).
* Statuses `C.warrantyStatuses`: Pending → Under Review → Evidence Recorded → Decision Made → Agency Coordinated → Closed. Displayed process: Client Complaint → Check Agreement & Dates → Record Evidence → Return / Replacement Decision → Coordinate Agency → Close Case.
* Alerts (`domain/alerts.ts`): warranty expiring ≤ 30 days, open complaints. Dashboard: open warranty count.
* Separately, `/domestic/warranty` = 9-month guarantee from `DomesticCase.handoverDate` + refund claims (see §1).

### Prisma models
`WarrantyCase` (`warranty_cases`): `code`, `division` (Labour | Domestic), `clientId?`, `clientLabel`, `candidateId?`, `issue`, `status`, `warrantyStart`, `warrantyExpiry`, `createdAt`.

Gaps vs V8.7 design notes (`MODULE_WISE_WORKFLOW.md` §B steps 8–10, `V6_VS_V8_7…` §6) — add only if confirmed:
`orderId INT NULL`, `domesticCaseId INT NULL` (domestic cases currently link by free text), `complaintDate DATE NULL`, `claimType VARCHAR(20) NULL` (Replacement/Refund/Other), `replacementCandidateId INT NULL`, `resolution VARCHAR(2000) NULL`, `resolvedAt DATE NULL`, `notes TEXT NULL`, `updatedAt`, `createdById`, `archivedAt/ById/Reason`. Refund *amounts* should stay in finance tables (`refund_claims` / `receivable_payments`), not on the case.

### Dependencies
Companies, Candidates (and candidate status `Warranty`), Orders (gap), Domestic cases, Contracts (`warrantyTerms`), Agencies ("Coordinate agency" step; replacement sourcing), Finance (refunds), Users.

### Mapping to new ERP
| Method & path | Perm |
|---|---|
| `GET /warranty?division=&status=&expiring=` | `erp.access` |
| `GET /warranty/:id`, `POST /warranty`, `PUT /warranty/:id` | `erp.access` |
| `POST /warranty/:id/advance` (or `PUT /:id/status`) | `erp.access` |
| `POST /warranty/:id/replacement` (link replacement candidate) | `erp.access` — only after rule confirmed |
| `POST /warranty/:id/archive` / `restore`, `DELETE /warranty/:id` | `erp.admin` (delete only if status Pending, no links — proposal) |

Pages: `Warranty.jsx` (list, filters, expiring badges, create/edit modal), `WarrantyDetail.jsx` (timeline of status changes from `activity_log`, replacement link, documents). Candidate detail and company detail get a "Warranty" tab. Dashboard: open cases, expiring ≤ 30 days.

### Conflicts / unclear
* Period: V4 9 months for domestic from deployment; Next.js labour 3 months (illustrative), domestic manual on WarrantyCase **and** 9 months from handover on DomesticCase — two parallel domestic guarantee concepts.
* What starts the clock for labour (arrival? joining? visa print?) — OQ-8 still open.
* Replacement rules (free? within which period? who pays ticket/visa? same agency?) — not defined anywhere.

---

## 5. Demand Letters — size **S**

### V4 source
**Absent as a module.** "Demand Letter" is an attachment type (L134) stored against a company or order via `docButton('company'|'order')`. Related order fields in `orderFormHTML()` (L371): nationality, trade, qty, salary, food, accommodation, transport, otherAllow, contractYears, hours, gender, ageRange, experience.

### Existing Next.js implementation
* `/demands` (`demands/page.tsx`): register list (filters status/client), add, edit, delete. Notice says file storage/version history/approvals are **not available**.
* `saveDemand` (`repo/mutations-more.ts`): client must exist; linked order by code must exist; code `DL-1001`; audit.
* Form (`forms.ts` `demands`): client*, order, letter_date, countries, trades, quantities (free text), nationality, salary_benefits, signed (Yes/No), agency_allocation (text), status* (`C.demandStatuses`: Received, Under Review, Approved).

### Prisma models
`DemandLetter` (`demand_letters`): `code`, `clientId`, `orderId?`, `letterDate`, `countries`, `trades`, `quantities`, `nationality`, `salaryBenefits`, `signed` ("Yes"/"No"), `agencyAllocation`, `status`, `createdAt`.

Gaps: `notes TEXT NULL`, `updatedAt`, `createdById`, `archivedAt/ById/Reason`, `documents.demandLetterId INT NULL` (scanned/signed letter, versions via `Document.version/isCurrent`). Optional structured lines table `demand_letter_lines (demandLetterId, trade, qty, nationality, salary)` only if the client wants per-trade quantities validated against orders (question L2).

### Dependencies
Companies, Orders (and possibly creating an order from a letter), Agencies/Agency allocations (`agencyAllocation` is free text today), Documents, CRM pipeline stage "Demand Received" (`C.salesPipeline`), Leads/LeadRequirement (conversion), Users.

### Mapping to new ERP
| Method & path | Perm |
|---|---|
| `GET /demand-letters?clientId=&orderId=&status=` | `erp.access` |
| `GET /demand-letters/:id`, `POST`, `PUT /:id`, `PUT /:id/status` | `erp.access` |
| `POST /demand-letters/:id/documents` (reuse `services/files.ts`) | `erp.access` |
| `POST /:id/archive` / `restore`, `DELETE /:id` | `erp.admin` |

Pages: `DemandLetters.jsx` (+ detail with documents), "Demand letters" tab on `CompanyDetail.jsx` and `OrderDetail.jsx`. Nav under "1 · Demand". Dashboard: letters Received/Under Review.

### Conflicts / unclear
* Status list (3 values) has no Rejected/Revised/Expired; no validity/attestation fields — not defined by V4 or V8.
* Relationship to orders: 1 letter → many orders? must quantities match the order?

---

## 6. Service Fees — size **M**

### V4 source
**No service-fee module.** The closest V4 logic is the per-order **recruitment fee** in `orderFormHTML()` (L371, section "Agency & fees"): `agency`, `rate` (QAR per candidate), `payer` (Agent / Client — "who pays recruitment fee?"), `trigger` (Revenue earned at Deployed / Arrived / Selected), `qvcFee` (500), `visaFee` (360), `qvcPayer`, `visaPayer` (Leads Global / Client / Agent). Calculations: `earned(c)` (L261: rate counts when the candidate reaches the trigger), `candidateCosts(c)` (L262), `metrics()`, `companyStats()`; `exportProfit()`.

### Existing Next.js implementation
* `/service-fees` (`requirePermission('finance.view')`): "Blue-Collar Service Charges" — optional **client-paid** charge per deployed worker or per order, off unless enabled; agreements, eligible/invoiceable workers, invoices, receipts.
* Mutations (`repo/mutations-v8.ts`): `saveServiceTerm` (client must not be Corporate-only; order must belong to client), `eligibleWorkers` (candidates at trigger stages, `C.v8.serviceTriggerStages`, V8-Q4), `saveServiceInvoice` (term enabled; workers ≤ reached-and-not-invoiced; per-order basis invoiced once — V8-Q5), `saveServicePayment` (≤ outstanding; RC- receipt). Taxes flagged only.
* V4's per-order rate/trigger lives on `Order` (`ratePerHead`, `revenueTrigger`, `qvcFee`, `visaFee`, `qvcPayer`, `visaPayer`) and is already handled by Express orders/finance.

### Prisma models
* `ServiceFeeTerm` (`service_fee_terms`): `clientId`, `orderId?`, `enabled`, `currency` (USD/QAR), `basis` (worker/order), `amount`, `trigger`, `taxable`, `notes`.
* `ServiceFeeInvoice` (`service_fee_invoices`): `code`, `termId`, `invoiceNo`, `date`, `workers`, `amount`, `note`; receipts `ReceivablePayment.serviceInvoiceId`.

Gaps: V4 `payer` (Agent/Client for the recruitment fee) has **no column on `orders`** → `orders.feePayer VARCHAR(10) NULL`. Terms: `updatedAt`, `archivedAt/ById/Reason` (instead of hard delete). Invoices: `cancelledAt`, `cancelledById`, `cancelReason` (mirror finance_entries cancel trail). Optional `serviceFeeInvoiceId` link from candidates invoiced (to know *which* workers were invoiced) — question S3.

### Dependencies
Companies (labour segment), Orders, Candidates (status gates the trigger), Finance (`receivable_payments`; dashboard money widgets), Contracts (`agreementType` "Service fee agreement").

### Mapping to new ERP
| Method & path | Perm |
|---|---|
| `GET /service-fees/terms`, `POST`, `PUT /:id`, archive (`erp.admin`) | `erp.finance` |
| `GET /service-fees/terms/:id/eligible` | `erp.finance` |
| `GET /service-fees/invoices`, `POST /service-fees/invoices`, `POST /invoices/:id/cancel` (reason) | `erp.finance` |
| `POST /service-fees/invoices/:id/receipts`, receipt cancel | `erp.finance` |

Pages: `ServiceFees.jsx` (Agreements tab, Invoices tab, receipt modal) under "3 · Money"; "Service charge" panel on `OrderDetail.jsx`/`CompanyDetail.jsx` (finance only). Dashboard money: service charges outstanding USD/QAR.

### Conflicts / unclear
* "Service fees" may mean V4's agent-/client-paid **recruitment fee per candidate** (rate × trigger) rather than V8's optional client service charge. Both exist in the data model; confirm which the client means.
* Currency: service charges in USD, everything else QAR; no FX rule.
* Receipts are not posted to `finance_entries`, so the cash/QIIB totals on the dashboard exclude them.

---

## 7. Tickets (air tickets / travel & arrival) — size **M**

### V4 source
Part of the candidate process, not a separate module:
* Candidate fields (`blankCandidate`, L174): `ticket` (Pending / Booked / Issued), `airline`, `flightNo`, `pnr`, `route` (e.g. "KTM → DOH"), `departureDate`, `arrivalDate`, `deploymentDate`.
* `processForm()` section "7 · Ticket & travel" and "8 · Arrival & deployment" (L601–602) with "Upload ticket" (`quickDoc('Ticket')`); `visa()` page "Visa & Deployment" quick inline row update `saveVisaRow()` (L619–625).
* Rules: `deriveStage()` (L278) — ticket ≠ Pending ⇒ stage "Ticket"; arrivalDate ⇒ "Arrived"; deploymentDate ⇒ "Deployed"; stage never moves backwards. `STEPS` (L266): ticket done when Issued, active when Booked. `REQUIRED_DOCS` includes Ticket. Dashboard alert (L305–315): flights departing within 14 days with no arrival. Revenue `earned()` depends on Arrived/Deployed. Export `exportProcess()` includes airline, flight, PNR, departure.

### Existing Next.js implementation
* `/tickets` (`tickets/page.tsx`): "Tickets & Arrival Coordination" — travel records per candidate: ticket by (Client/Agency), flight details, flight date (saved on candidate), pickup driver name/phone, step (`C.ticketSteps`: Pending → Request Booking → Flight Details Shared → Arrival Notice), next step, edit, delete.
* `saveTicket` (`repo/mutations-more.ts`): candidate must be at `TRAVEL_STAGES` (Visa Printed, Deployment Ready, Arrived, Joined, Warranty); one record per candidate.
* Alerts (`domain/alerts.ts`): missing ticket responsibility, booking request, missing flight date, missing driver.

### Prisma models
* `TravelRecord` (`travel_records`, 1:1 candidate): `ticketBy`, `flight`, `driverName`, `driverPhone`, `step`, `airline`, `pnr`, `route`, `departureDate`, `arrivalDate`.
* `CandidateProcess` (`candidate_process`): `ticketDate`, `ticketStatus`, `arrivalDate`, `arrivalStatus`, `deployedDate`, `deployedStatus` (Express nine-step tracker, `PROCESS_STEPS` in `server/src/lib/constants.ts`; statuses PENDING/IN_PROGRESS/DONE/FAILED).
* `Candidate.flightDate` (V6 field; Express `PUT /candidates/:id/process` copies `ticketDate` into it).
* `Document` category `TICKET`.

V4 coverage: all V4 ticket fields exist except a separate **flight number** (`TravelRecord.flight` is free text) → optional `travel_records.flightNo VARCHAR(20) NULL`; plus `updatedAt`, `createdById`. V4 ticket status (Pending/Booked/Issued) ≠ Next.js steps ≠ CandidateProcess statuses → mapping needed, not new columns.

### Dependencies
Candidates (status ≥ Visa Printed), CandidateProcess (nine-step tracker), Orders/Companies (filters), Agencies (`ticketBy = Agency`), Documents (ticket copy), Finance (if ticket cost is tracked — not in V4), Dashboard alerts.

### Mapping to new ERP
| Method & path | Perm |
|---|---|
| `GET /tickets?clientId=&orderId=&step=&from=&to=` (candidates ≥ Visa Printed with their travel record) | `erp.access` |
| `PUT /candidates/:id/travel` (upsert TravelRecord; sync `CandidateProcess.ticket*`, `arrival*` and `Candidate.flightDate` in one transaction) | `erp.access` |
| `POST /candidates/:id/travel/advance` | `erp.access` |
| `DELETE /candidates/:id/travel` | `erp.admin` |
| `GET /tickets/export` (csv) | `erp.access` |

Pages: `Tickets.jsx` ("Travel & arrival" board: upcoming departures, missing details), "Travel" panel on `CandidateDetail.jsx` (edit modal, upload ticket via existing documents endpoint). Nav under "4 · Processing". Dashboard: flights in next 14 days, missing driver/ticket responsibility.

### Conflicts / unclear
* **Three sources of truth** for ticket/arrival (TravelRecord, CandidateProcess, Candidate.flightDate + stage). Must pick one master and sync the rest.
* Name clash: "Tickets" here is air tickets; confirm the client does not also want **support/helpdesk tickets** (nothing in V4 or Next.js for that).
* Who books/pays tickets per country/order (Client vs Agency) is not stored on the order.

---

## 8. Tasks — size **M**

### V4 source
**Absent.** Closest is the computed list "Action items & reminders" in `dashboard()` (L305–321): new leads, interviews in next 14 days, QVC/medical in next 7 days, flights in next 14 days, visas expiring ≤ 30 days, offer letters unsigned > 3 days, new CVs, agency balances due ≤ 14 days (finance only). No owner, due date or completion.

### Existing Next.js implementation
* `/tasks` (`tasks/page.tsx`): "Tasks & Alerts" — tasks list (all for `tasks.assign`, otherwise own/created), metrics (open, overdue, escalate, due today), done/reopen toggle, edit, delete (assigners only); "Reminders from the records" (alerts + contract expiry bands + domestic guarantee ≤ 30 d + overdue placement fees for finance).
* `saveTask`: only `tasks.assign` may assign to others; assignee must be active; staff edit only own/created tasks. `setTaskStatus` Open ↔ Done (`doneAt`). `taskState`: Done / No due date / Upcoming / Due today / Overdue / Escalate (≥ 3 days late, V8-Q6). Kinds `C.v8.taskKinds`, priorities Normal/High.
* No e-mail/WhatsApp sending.

### Prisma models
`Task` (`tasks`): `code`, `title`, `detail`, `kind`, `assigneeId`→User, `createdById` (no relation), `dueDate`, `priority`, `status` (Open/Done), `linkedEntity`, `linkedCode`, `doneAt`, `createdAt`. Also `Notification` (in-app, per user, `app`), `FollowUp` (CRM) and `services/reminders.ts` (interval job for follow-ups).

Gaps: `updatedAt`, `linkedId INT NULL` (numeric link for deep links), `notifiedAt DATETIME NULL` (so the reminder job notifies once), `app VARCHAR(5) NULL` (ERP vs Next.js origin, optional). `status` stays Open/Done unless the client wants In Progress/Cancelled (question T2).

### Dependencies
Users (assignee, creator), every module via `linkedEntity/linkedCode`, Notifications + sockets (`emitUser`), reminders job, Dashboard.

### Mapping to new ERP
| Method & path | Perm |
|---|---|
| `GET /tasks?mine=&status=&state=&assigneeId=` | `erp.access` (non-admin sees own/created only) |
| `POST /tasks`, `PUT /tasks/:id` | `erp.access`; assigning to others needs `erp.admin` (mirror `tasks.assign`) |
| `POST /tasks/:id/done` / `reopen` | assignee, creator or `erp.admin` |
| `DELETE /tasks/:id` | `erp.admin` |
| `GET /tasks/reminders` | `erp.access` (money reminders only with `erp.finance`; contract reminders only with contracts perm) |

Pages: `Tasks.jsx` (My tasks / All tasks tabs, state badges, create/edit modal, done toggle), "Add task" button on detail pages pre-filling `linkedEntity/linkedId`. Notification on assignment and on due date (via `notifyUser`). Nav "7 · Control". Dashboard: open, overdue, escalate.

### Conflicts / unclear
* Escalation threshold (3 days) and "staff may only assign to themselves" are assumptions (V8-Q6).
* Should computed reminders auto-create tasks, or stay a separate read-only list?

---

## 9. Cross-module dependency summary

| Module | Companies | Orders | Candidates | Agency / Agency orders | Finance | Users | Other modules |
|---|---|---|---|---|---|---|---|
| Domestic | — (sponsor is individual) | — | (worker link: question) | — | `receivable_payments`, `refund_claims`, `finance_entries` (division domestic) | creator, MD decision | Contracts, Warranty, Tasks |
| Corporate | **Client segment Corporate/Both** (Express hides these today) | — | (optional link) | — | `placement_fees`, `receivable_payments` | creator | Contracts, Tasks |
| Contracts | folder owner (labour/corporate) | optional link | — | (agency agreements: question) | billing terms text only | uploader, audit | Domestic (sponsor folder), Tasks (expiry) |
| Warranty | client | (gap) | candidate, replacement | coordinate agency | refunds | creator | Domestic, Contracts (`warrantyTerms`) |
| Demand Letters | required | optional link | — | allocation (text) | — | creator | CRM pipeline, Documents |
| Service Fees | labour client | optional scope | trigger by status | — | invoices, receipts | creator | Contracts |
| Tickets | filter | filter | **required** (≥ Visa Printed) | ticket by agency | (ticket cost: not tracked) | — | CandidateProcess, Documents |
| Tasks | via link | via link | via link | via link | finance reminders | **assignee/creator** | all (linked records), Notifications |

Shared infrastructure needed first: perms in `roles.ts`, crypto port (QID + contract files), counter formatter (padded codes), archive helper generalisation, a confirm/reason modal in `@lgm/shared`, `documents` FK columns.

## 10. Recommended implementation order

| # | Step | Why |
|---|---|---|
| 0 | **Foundation**: one additive migration (all nullable columns below, after client answers), new perms (`erp.contracts.view/manage`, `erp.refund.approve`), port `src/lib/crypto.ts` to the server, padded-code helper, shared `ConfirmDialog` / `ReasonModal`, extend `services/files.ts` for new document owners | Unblocks every module |
| 1 | **Tasks** (M) | Independent; gives reminders/notifications the later modules plug into |
| 2 | **Demand Letters** (S) | Small, only Companies/Orders; fits "1 · Demand" |
| 3 | **Tickets** (M) | Builds on existing candidates/process routes; resolve the single-source-of-truth decision first |
| 4 | **Warranty** (M) – labour part | Needs candidates + companies; domestic part waits for step 6 |
| 5 | **Contracts** (L) | Needs crypto/storage port; company folders first, sponsor folders after step 6 |
| 6 | **Domestic** (L) | Largest rules set (QID encryption, payments, refunds, MD decision) |
| 7 | **Corporate** (L) | Needs Corporate-segment company handling in Express |
| 8 | **Service Fees** (M) | Finance-only, depends on candidate status triggers and orders |
| 9 | Dashboard + reports + legacy import of V4 `domestic`/`corporate`/`attachments` | After all models are settled |

### Consolidated additive migration (proposal — nothing renamed or dropped; apply only confirmed items)

| Table | New nullable columns |
|---|---|
| `domestic_cases` | `workerName`, `workerPassport`, `notes`, `updatedAt`, `createdById`, `archivedAt`, `archivedById`, `archiveReason` |
| `corporate_vacancies`, `corporate_placements` | `updatedAt`, `archivedAt`, `archivedById`, `archiveReason`; placements optionally `candidateId`, `phone`, `email`, `passportOrQid` |
| `contracts` | `updatedAt`, `createdById`, `archivedById`, `archiveReason`; optionally `agencyId`, `renewalOfId` |
| `warranty_cases` | `orderId`, `domesticCaseId`, `complaintDate`, `claimType`, `replacementCandidateId`, `resolution`, `resolvedAt`, `notes`, `updatedAt`, `createdById`, `archivedAt`, `archivedById`, `archiveReason` |
| `demand_letters` | `notes`, `updatedAt`, `createdById`, `archivedAt`, `archivedById`, `archiveReason`; optional new table `demand_letter_lines` |
| `orders` | `feePayer` |
| `service_fee_terms` | `updatedAt`, `archivedAt`, `archivedById`, `archiveReason` |
| `service_fee_invoices` | `cancelledAt`, `cancelledById`, `cancelReason` |
| `travel_records` | `flightNo`, `updatedAt`, `createdById` |
| `tasks` | `updatedAt`, `linkedId`, `notifiedAt`, `app` |
| `documents` | `domesticCaseId`, `placementId`, `demandLetterId`, `warrantyCaseId`, `contractId` (only if contracts move to `documents`) |

## 11. Open questions for the client (consolidated)

**General**
1. G1 — Permissions in the new ERP: should Express follow the Next.js per-module levels (`role_access`, editable by the MD) or the flat perms in `roles.ts`? Does `rec_admin` see money and contracts like Nitija?
2. G2 — Delete vs archive: which of the eight record types may ever be hard-deleted (and by whom), and which must only be archived?
3. G3 — Will the Next.js screens for these modules be retired once the ERP pages exist (avoid two places editing the same rows)?
4. G4 — Should V4 `domestic`, `corporate` and their attachments be imported into the new tables? If yes, the mapping rules below (D2, D3, C1) are needed.

**Domestic**
5. D1 — One record per **worker** (V4) or per **sponsor case** (Next.js)? Should a sponsor have several workers / requirements (V8.7 design)?
6. D2 — Does V4 "deployment date" mean arrival or handover? What starts the 9-month guarantee (V4: deployment; Next.js: handover)?
7. D3 — For legacy rows, are V4 "advance" and "balance" amounts to become a fee agreement (advance + balance) and an "Advance" receipt?
8. D4 — Legal confirmation of the refund rule (3 months full less government fees, then 15%/month to month 9) and whether government fees are deducted or added.
9. D5 — Should domestic payments also post to `finance_entries` (division domestic, QIIB) so there is one ledger?
10. D6 — Is the domestic worker category list the V4 one (Maid, Cook, Driver, Gardener, Other) or the V8 one?

**Corporate**
11. C1 — Fee basis: only half / one month / custom, or any multiplier (V4 allowed e.g. 1.5)?
12. C2 — Should corporate candidates be full candidate records (passport, documents, process) or just a name on the placement?
13. C3 — Does the fee clock start at confirmed joining for every client, and what happens on replacement (stage "Replaced")?
14. C4 — Should a company be allowed in both divisions ("Both"), and should the Blue-Collar company list in the ERP keep hiding Corporate-only companies?

**Contracts**
15. K1 — Who may view, upload and download contracts (currently MD + Nitija only)?
16. K2 — Do agency agreements and quotations belong in the contract library?
17. K3 — Are the 90 / 30 / 7-day expiry alerts right, and who receives them?

**Warranty / replacement**
18. W1 — Labour warranty length and start event (arrival, joining, visa print) — OQ-8.
19. W2 — Replacement rules: within what period, who pays visa/ticket, same agency, does the replacement get a new warranty?
20. W3 — Should domestic complaints live in the warranty register, the domestic guarantee screen, or both (today they are separate)?
21. W4 — Status list: keep the 6-step workflow, or V8.7's Active / Open / Resolved / Expired with claim type?

**Demand letters**
22. L1 — Additional statuses (Rejected, Revised, Expired)? Validity / attestation dates?
23. L2 — Should trade-wise quantities be structured and checked against the order quantity?
24. L3 — Can one demand letter cover several orders, or one order several letters?

**Service fees**
25. S1 — Which "service fee" is meant: the per-candidate recruitment fee on the order (V4: rate, payer Agent/Client, trigger) or the optional client-paid service charge (V8)? Or both?
26. S2 — Trigger stage mapping (V8-Q4) and "per-order charge invoiced once" (V8-Q5) — confirm.
27. S3 — Must each invoice list the exact workers it covers? Tax/VAT handling? USD→QAR conversion for reports?

**Tickets**
28. TK1 — Confirm "Tickets" = flight tickets / arrival coordination (not a help-desk ticket system).
29. TK2 — Which status list: V4 (Pending/Booked/Issued) or Next.js (Pending → Request Booking → Flight Details Shared → Arrival Notice)? Which record is the master (travel record vs nine-step tracker)?
30. TK3 — Should ticket cost and payer (client/agency/Leads Global) be recorded per order or per candidate?

**Tasks**
31. T1 — Escalation after 3 days late, to whom? May staff assign tasks to colleagues?
32. T2 — Extra statuses (In Progress, Cancelled)? Should computed reminders create tasks automatically?
33. T3 — E-mail / WhatsApp notifications: which provider and templates (not connected anywhere today)?
