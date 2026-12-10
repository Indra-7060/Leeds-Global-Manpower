# Release migrations: `main` → `development` (Next.js release, phase 1)

> Generated from the SQL files on 2026-12-10 and verified by a rehearsal (below). **Not applied to production.** Applying them is
> approval gate 1 in `VERCEL_DEPLOYMENT_GUIDE.md`.

The production database has `main`'s five migrations (`20261105000000_init` … `20261109000000_stored_files`). `development` adds
the four below, in this order. The exact SQL is in each `migration.sql`; the tables here are extracted from those files and
cross-checked against them (statement counts match: 18 tables created, 186 columns added, 12 indexes, 54 foreign keys).

## Safety properties (checked mechanically)
| Property | Result |
|---|---|
| `DROP`, `TRUNCATE`, `DELETE`, `UPDATE`, `RENAME`, column type changes (`MODIFY` / `CHANGE`) | **none** in any of the four files |
| Added columns that are `NOT NULL` without a default | **none** — every existing row stays valid |
| Foreign keys or unique indexes on a column that already holds data | **none** — every constraint is on a new table or a newly added (empty) column, so the migration cannot fail because of existing rows |
| Files of `main`'s five migrations changed on `development` | **none** — their checksums in `_prisma_migrations` still match |
| `npm run build` runs migrations | **no** — only `prisma generate` (postinstall) and `next build` |

## Rehearsal (local, disposable databases only)
1. A fresh local database got `main`'s five migrations, then three synthetic rows in **every** table (35 tables, 105 rows, all
   columns filled, foreign keys pointing at real parent rows).
2. `scripts/release/db-fingerprint.mts snapshot` → `prisma migrate deploy` with `development`'s migrations → `… compare`:
   **all 35 tables identical** (rows and every existing value). A deliberate change to one value was then reported as `CHANGED`.
3. `prisma migrate status`: up to date. `prisma migrate diff` (database vs `schema.prisma`): **empty** — no drift.
4. On that upgraded database: the **new** code's suites passed (`test:db` 101 PASS, `test:v8` 121 PASS, 0 FAIL), and the **current
   live code (`main`)** passed its own suites too (`test:db` 76 PASS, `test:v8` 95 PASS, 0 FAIL). So the live site keeps working
   between the migration and the deployment, and a rollback of the app needs no database rollback.
5. Not covered locally: the production engine itself. Local is MySQL 8.4; production is probably TiDB Cloud (see
   `src/lib/db-config.ts`). `main`'s migrations, which use the same statement forms (CREATE TABLE, ADD COLUMN, FOREIGN KEY, indexes),
   were applied there successfully; the restore test in the guide can also rehearse these four on a copy of production.

### `20261210000000_crm_erp_shared_backend`

File `prisma/migrations/20261210000000_crm_erp_shared_backend/migration.sql` — 658 lines, sha256 `039d317d1d1523cdfc475dc11638481162348911a57990321140ff2f332ac1e5` (Prisma stores this checksum in `_prisma_migrations`).

**New tables (17)** — empty when created:

| Table | Columns | Keys / indexes |
|---|---|---|
| `refresh_sessions` | id, userId, app, tokenHash, family, expiresAt, revokedAt, replacedBy, userAgent, ip, createdAt | UNIQUE INDEX refresh_sessions_tokenHash_key(tokenHash); INDEX refresh_sessions_userId_idx(userId); INDEX refresh_sessions_family_idx(family); PK(id) |
| `password_reset_tokens` | id, userId, tokenHash, expiresAt, usedAt, createdById, createdAt | UNIQUE INDEX password_reset_tokens_tokenHash_key(tokenHash); PK(id) |
| `notifications` | id, userId, app, type, title, body, link, readAt, createdAt | INDEX notifications_userId_readAt_idx(userId, readAt); PK(id) |
| `crm_attendance` | id, workspace, userId, workDate, checkInAt, checkOutAt, checkInLat, checkInLng, checkOutLat, checkOutLng, status, notes, createdAt, updatedAt | INDEX crm_attendance_workspace_workDate_idx(workspace, workDate); UNIQUE INDEX crm_attendance_userId_workDate_key(userId, workDate); PK(id) |
| `client_contacts` | id, workspace, clientId, name, designation, phone, email, isPrimary, notes, createdAt, updatedAt | INDEX client_contacts_clientId_idx(clientId); PK(id) |
| `crm_follow_ups` | id, workspace, clientId, visitId, assignedToId, scheduleType, dueAt, status, note, outcome, completedAt, notifiedAt, createdById, createdAt, updatedAt | INDEX crm_follow_ups_status_dueAt_idx(status, dueAt); INDEX crm_follow_ups_assignedToId_status_idx(assignedToId, status); INDEX crm_follow_ups_workspace_clientId_idx(workspace, clientId); PK(id) |
| `crm_leads` | id, workspace, code, clientId, visitId, executiveId, title, notes, transferStatus, sentAt, transferredAt, lastError, returnedReason, createdAt, updatedAt | INDEX crm_leads_workspace_transferStatus_idx(workspace, transferStatus); UNIQUE INDEX crm_leads_workspace_code_key(workspace, code); PK(id) |
| `crm_lead_requirements` | id, workspace, leadId, visitId, clientId, orderId, trade, quantity, nationality, gender, salary, foodAllowance, accommodation, transport, contractYears, workCountry, notes, createdAt | UNIQUE INDEX crm_lead_requirements_orderId_key(orderId); INDEX crm_lead_requirements_leadId_idx(leadId); PK(id) |
| `lead_conversions` | id, leadId, clientId, convertedById, status, error, createdAt, updatedAt | UNIQUE INDEX lead_conversions_leadId_key(leadId); PK(id) |
| `lead_transfer_events` | id, leadId, action, status, message, userId, createdAt | INDEX lead_transfer_events_leadId_idx(leadId); PK(id) |
| `file_objects` | id, workspace, storageKey, originalName, mime, size, sha256, uploadedById, createdAt | UNIQUE INDEX file_objects_storageKey_key(storageKey); PK(id) |
| `documents` | id, workspace, category, title, fileId, version, isCurrent, status, expiryDate, verifiedById, verifiedAt, note, uploadedById, createdAt, clientId, visitId, orderId, candidateId, cvIntakeId | INDEX documents_candidateId_category_idx(candidateId, category); INDEX documents_clientId_idx(clientId); INDEX documents_orderId_idx(orderId); INDEX documents_visitId_idx(visitId); INDEX documents_workspace_expiryDate_idx(workspace, expiryDate); PK(id) |
| `visa_quotas` | id, workspace, clientId, orderId, visaNo, nationality, trade, gender, quantity, used, issueDate, expiryDate, notes, createdAt | INDEX visa_quotas_workspace_clientId_idx(workspace, clientId); PK(id) |
| `cv_submissions` | id, workspace, code, orderId, clientId, submittedAt, method, status, notes, createdById, createdAt | INDEX cv_submissions_orderId_idx(orderId); UNIQUE INDEX cv_submissions_workspace_code_key(workspace, code); PK(id) |
| `cv_submission_items` | id, submissionId, candidateId, decision, note, createdAt | UNIQUE INDEX cv_submission_items_submissionId_candidateId_key(submissionId, candidateId); PK(id) |
| `candidate_process` | id, workspace, candidateId, interviewDate, interviewStatus, offerDate, offerStatus, medicalDate, medicalStatus, qvcDate, qvcStatus, visaDate, visaNo, visaStatus, rpDate, rpNo, rpStatus, ticketDate, ticketStatus, arrivalDate, arrivalStatus, deployedDate, deployedStatus, currentStep, createdAt, updatedAt | UNIQUE INDEX candidate_process_candidateId_key(candidateId); INDEX candidate_process_workspace_currentStep_idx(workspace, currentStep); PK(id) |
| `agency_orders` | id, workspace, code, agencyId, orderId, clientId, quantity, feePerHead, otherCharges, currency, status, orderDate, notes, createdById, createdAt, updatedAt | UNIQUE INDEX agency_orders_workspace_code_key(workspace, code); PK(id) |

**Columns added to existing tables (119 in 12 tables)** — every one is nullable or has a default, so existing rows stay valid:

| Table | Added columns (type, null/default) |
|---|---|
| `activity_log` | `action` VARCHAR(60) default ''; `app` VARCHAR(5) default ''; `entityId` VARCHAR(40) default ''; `ip` VARCHAR(64) default '' |
| `candidate_stages` | `detail` TEXT NULL; `userId` INTEGER NULL |
| `candidates` | `cvIntakeId` INTEGER NULL; `dateOfBirth` DATE NULL; `email` VARCHAR(190) default ''; `experience` VARCHAR(160) default ''; `nationality` VARCHAR(80) default ''; `passportExpiry` DATE NULL; `phone` VARCHAR(40) default '' |
| `clients` | `address` VARCHAR(191) default ''; `assignedToId` INTEGER NULL; `city` VARCHAR(100) default ''; `country` VARCHAR(80) default ''; `crNo` VARCHAR(60) default ''; `createdById` INTEGER NULL; `crmStatus` VARCHAR(40) default ''; `email` VARCHAR(190) default ''; `industry` VARCHAR(120) default ''; `isRecruitmentClient` BOOLEAN default true; `notes` TEXT NULL; `phone` VARCHAR(40) default ''; `source` VARCHAR(20) default ''; `website` VARCHAR(190) default '' |
| `cv_intake_items` | `emailFrom` VARCHAR(190) default ''; `emailSubject` VARCHAR(191) default ''; `experience` VARCHAR(160) default ''; `extracted` JSON NULL; `fullName` VARCHAR(160) default ''; `importedById` INTEGER NULL; `messageId` VARCHAR(255) NULL; `nationality` VARCHAR(80) default ''; `passportNo` VARCHAR(30) default ''; `position` VARCHAR(120) default ''; `reviewedAt` DATETIME(3) NULL |
| `finance_entries` | `agencyOrderId` INTEGER NULL; `createdById` INTEGER NULL; `method` VARCHAR(30) default ''; `orderId` INTEGER NULL; `status` VARCHAR(12) default 'COMPLETED' |
| `interview_entries` | `salaryOffered` DECIMAL(14, 2) NULL |
| `interviews` | `assignedPerson` VARCHAR(120) default ''; `assignedToId` INTEGER NULL; `city` VARCHAR(80) default ''; `feedback` TEXT NULL; `interviewer` VARCHAR(160) default ''; `meetingLink` VARCHAR(500) default ''; `notes` TEXT NULL; `orderId` INTEGER NULL; `otherExpenses` DECIMAL(14, 2) NULL; `platform` VARCHAR(60) default ''; `time` VARCHAR(5) default ''; `travelCost` DECIMAL(14, 2) NULL; `travelFrom` DATE NULL; `travelTo` DATE NULL; `type` VARCHAR(10) default ''; `updatedAt` DATETIME(3) default CURRENT_TIMESTAMP(3); `venue` VARCHAR(190) default '' |
| `orders` | `accommodation` VARCHAR(120) default ''; `ageRange` VARCHAR(20) default ''; `agencyId` INTEGER NULL; `contractYears` DECIMAL(4, 1) NULL; `experience` VARCHAR(160) default ''; `foodAllowance` DECIMAL(14, 2) NULL; `gender` VARCHAR(10) default ''; `interviewMode` VARCHAR(10) default ''; `interviewRequirements` TEXT NULL; `jobLocation` VARCHAR(120) default ''; `leadId` INTEGER NULL; `notes` TEXT NULL; `orderDate` DATE NULL; `otherAllowances` VARCHAR(191) default ''; `qvcFee` DECIMAL(14, 2) NULL; `qvcPayer` VARCHAR(20) default ''; `ratePerHead` DECIMAL(14, 2) NULL; `revenueTrigger` VARCHAR(12) default 'DEPLOYED'; `salary` DECIMAL(14, 2) NULL; `title` VARCHAR(191) default ''; `transport` VARCHAR(120) default ''; `visaFee` DECIMAL(14, 2) NULL; `visaPayer` VARCHAR(20) default ''; `workCountry` VARCHAR(80) default ''; `workingHours` VARCHAR(60) default '' |
| `travel_records` | `airline` VARCHAR(80) default ''; `arrivalDate` DATE NULL; `departureDate` DATE NULL; `pnr` VARCHAR(20) default ''; `route` VARCHAR(80) default '' |
| `users` | `executiveNo` INTEGER NULL; `failedLogins` INTEGER default 0; `lastLoginAt` DATETIME(3) NULL; `lockedUntil` DATETIME(3) NULL; `mustChangePassword` BOOLEAN default false; `notes` TEXT NULL; `phone` VARCHAR(40) default ''; `placeholder` BOOLEAN default false; `territory` VARCHAR(120) default ''; `username` VARCHAR(50) NULL |
| `visits` | `checkInAt` DATETIME(3) NULL; `checkInLat` DECIMAL(9, 6) NULL; `checkInLng` DECIMAL(9, 6) NULL; `checkOutAt` DATETIME(3) NULL; `checkOutLat` DECIMAL(9, 6) NULL; `checkOutLng` DECIMAL(9, 6) NULL; `contactId` INTEGER NULL; `discussion` TEXT NULL; `followUpRemarks` TEXT NULL; `location` VARCHAR(191) default ''; `personMet` VARCHAR(120) default ''; `personMetDesignation` VARCHAR(120) default ''; `personMetEmail` VARCHAR(190) default ''; `personMetPhone` VARCHAR(40) default ''; `purpose` VARCHAR(80) default ''; `status` VARCHAR(12) default 'COMPLETED'; `updatedAt` DATETIME(3) default CURRENT_TIMESTAMP(3); `userId` INTEGER NULL |

**Indexes (7)**

| Table | Index | Columns | Unique |
|---|---|---|---|
| `clients` | `clients_workspace_isRecruitmentClient_idx` | workspace, isRecruitmentClient |  |
| `cv_intake_items` | `cv_intake_items_messageId_key` | messageId | yes |
| `finance_entries` | `finance_entries_agencyOrderId_idx` | agencyOrderId |  |
| `users` | `users_username_key` | username | yes |
| `users` | `users_executiveNo_key` | executiveNo | yes |
| `visits` | `visits_userId_date_idx` | userId, date |  |
| `visits` | `visits_status_idx` | status |  |

**Foreign keys (48)**

| Table.column | → References | On delete | On update |
|---|---|---|---|
| `clients.createdById` | `users.id` | SET NULL | CASCADE |
| `clients.assignedToId` | `users.id` | SET NULL | CASCADE |
| `visits.userId` | `users.id` | SET NULL | CASCADE |
| `visits.contactId` | `client_contacts.id` | SET NULL | CASCADE |
| `orders.leadId` | `crm_leads.id` | SET NULL | CASCADE |
| `orders.agencyId` | `agencies.id` | SET NULL | CASCADE |
| `candidates.cvIntakeId` | `cv_intake_items.id` | SET NULL | CASCADE |
| `interviews.orderId` | `orders.id` | SET NULL | CASCADE |
| `finance_entries.agencyOrderId` | `agency_orders.id` | RESTRICT | CASCADE |
| `finance_entries.orderId` | `orders.id` | SET NULL | CASCADE |
| `refresh_sessions.userId` | `users.id` | CASCADE | CASCADE |
| `password_reset_tokens.userId` | `users.id` | CASCADE | CASCADE |
| `notifications.userId` | `users.id` | CASCADE | CASCADE |
| `crm_attendance.userId` | `users.id` | CASCADE | CASCADE |
| `client_contacts.clientId` | `clients.id` | CASCADE | CASCADE |
| `crm_follow_ups.clientId` | `clients.id` | CASCADE | CASCADE |
| `crm_follow_ups.visitId` | `visits.id` | SET NULL | CASCADE |
| `crm_follow_ups.assignedToId` | `users.id` | SET NULL | CASCADE |
| `crm_leads.clientId` | `clients.id` | RESTRICT | CASCADE |
| `crm_leads.visitId` | `visits.id` | SET NULL | CASCADE |
| `crm_leads.executiveId` | `users.id` | SET NULL | CASCADE |
| `crm_lead_requirements.leadId` | `crm_leads.id` | CASCADE | CASCADE |
| `crm_lead_requirements.visitId` | `visits.id` | SET NULL | CASCADE |
| `crm_lead_requirements.clientId` | `clients.id` | RESTRICT | CASCADE |
| `crm_lead_requirements.orderId` | `orders.id` | SET NULL | CASCADE |
| `lead_conversions.leadId` | `crm_leads.id` | CASCADE | CASCADE |
| `lead_conversions.clientId` | `clients.id` | RESTRICT | CASCADE |
| `lead_conversions.convertedById` | `users.id` | SET NULL | CASCADE |
| `lead_transfer_events.leadId` | `crm_leads.id` | CASCADE | CASCADE |
| `lead_transfer_events.userId` | `users.id` | SET NULL | CASCADE |
| `file_objects.uploadedById` | `users.id` | SET NULL | CASCADE |
| `documents.fileId` | `file_objects.id` | RESTRICT | CASCADE |
| `documents.verifiedById` | `users.id` | SET NULL | CASCADE |
| `documents.clientId` | `clients.id` | CASCADE | CASCADE |
| `documents.visitId` | `visits.id` | CASCADE | CASCADE |
| `documents.orderId` | `orders.id` | CASCADE | CASCADE |
| `documents.candidateId` | `candidates.id` | CASCADE | CASCADE |
| `documents.cvIntakeId` | `cv_intake_items.id` | CASCADE | CASCADE |
| `visa_quotas.clientId` | `clients.id` | RESTRICT | CASCADE |
| `visa_quotas.orderId` | `orders.id` | SET NULL | CASCADE |
| `cv_submissions.orderId` | `orders.id` | RESTRICT | CASCADE |
| `cv_submissions.clientId` | `clients.id` | RESTRICT | CASCADE |
| `cv_submission_items.submissionId` | `cv_submissions.id` | CASCADE | CASCADE |
| `cv_submission_items.candidateId` | `candidates.id` | CASCADE | CASCADE |
| `candidate_process.candidateId` | `candidates.id` | CASCADE | CASCADE |
| `agency_orders.agencyId` | `agencies.id` | RESTRICT | CASCADE |
| `agency_orders.orderId` | `orders.id` | SET NULL | CASCADE |
| `agency_orders.clientId` | `clients.id` | SET NULL | CASCADE |

### `20261211000000_legacy_imports`

File `prisma/migrations/20261211000000_legacy_imports/migration.sql` — 18 lines, sha256 `c5e47a4f96653f0e6a88d0e95e29b0815b062ca715a30bba5e68ae071a21e7ca` (Prisma stores this checksum in `_prisma_migrations`).

**New tables (1)** — empty when created:

| Table | Columns | Keys / indexes |
|---|---|---|
| `legacy_imports` | id, workspace, source, kind, legacyId, entity, entityId, importedById, importedAt | INDEX legacy_imports_entity_entityId_idx(entity, entityId); UNIQUE INDEX legacy_imports_workspace_source_kind_legacyId_key(workspace, source, kind, legacyId); PK(id) |

### `20261212000000_manual_archive_cancel`

File `prisma/migrations/20261212000000_manual_archive_cancel/migration.sql` — 18 lines, sha256 `86dd0ddc1ecc6faf2ff4d7c7e3873f351c27e21c5e5fc7ae15c0c27424c3ee03` (Prisma stores this checksum in `_prisma_migrations`).

**Columns added to existing tables (11 in 3 tables)** — every one is nullable or has a default, so existing rows stay valid:

| Table | Added columns (type, null/default) |
|---|---|
| `clients` | `archivedAt` DATETIME(3) NULL; `archivedById` INTEGER NULL; `archiveReason` VARCHAR(190) NULL |
| `agencies` | `archivedAt` DATETIME(3) NULL; `archivedById` INTEGER NULL; `archiveReason` VARCHAR(190) NULL |
| `finance_entries` | `updatedAt` DATETIME(3) NULL; `updatedById` INTEGER NULL; `cancelledAt` DATETIME(3) NULL; `cancelledById` INTEGER NULL; `cancelReason` VARCHAR(190) NULL |

### `20261213000000_v4_modules_additive`

File `prisma/migrations/20261213000000_v4_modules_additive/migration.sql` — 113 lines, sha256 `f8dbe732e9c4b3457ccaddcef1bf091f765a73a9b6d685d7aa121cfaa1e9ae28` (Prisma stores this checksum in `_prisma_migrations`).

**Columns added to existing tables (56 in 11 tables)** — every one is nullable or has a default, so existing rows stay valid:

| Table | Added columns (type, null/default) |
|---|---|
| `demand_letters` | `archiveReason` VARCHAR(190) NULL; `archivedAt` DATETIME(3) NULL; `archivedById` INTEGER NULL; `createdById` INTEGER NULL; `notes` TEXT NULL; `updatedAt` DATETIME(3) NULL |
| `travel_records` | `createdById` INTEGER NULL; `flightNo` VARCHAR(20) NULL; `updatedAt` DATETIME(3) NULL |
| `warranty_cases` | `archiveReason` VARCHAR(190) NULL; `archivedAt` DATETIME(3) NULL; `archivedById` INTEGER NULL; `claimType` VARCHAR(20) NULL; `complaintDate` DATE NULL; `createdById` INTEGER NULL; `domesticCaseId` INTEGER NULL; `notes` TEXT NULL; `orderId` INTEGER NULL; `replacementCandidateId` INTEGER NULL; `resolution` VARCHAR(2000) NULL; `resolvedAt` DATE NULL; `updatedAt` DATETIME(3) NULL |
| `domestic_cases` | `archiveReason` VARCHAR(190) NULL; `archivedAt` DATETIME(3) NULL; `archivedById` INTEGER NULL; `createdById` INTEGER NULL; `notes` TEXT NULL; `updatedAt` DATETIME(3) NULL; `workerName` VARCHAR(160) NULL; `workerPassport` VARCHAR(30) NULL |
| `corporate_vacancies` | `archiveReason` VARCHAR(190) NULL; `archivedAt` DATETIME(3) NULL; `archivedById` INTEGER NULL; `updatedAt` DATETIME(3) NULL |
| `corporate_placements` | `archiveReason` VARCHAR(190) NULL; `archivedAt` DATETIME(3) NULL; `archivedById` INTEGER NULL; `updatedAt` DATETIME(3) NULL |
| `service_fee_terms` | `archiveReason` VARCHAR(190) NULL; `archivedAt` DATETIME(3) NULL; `archivedById` INTEGER NULL; `updatedAt` DATETIME(3) NULL |
| `service_fee_invoices` | `cancelReason` VARCHAR(190) NULL; `cancelledAt` DATETIME(3) NULL; `cancelledById` INTEGER NULL |
| `contracts` | `archiveReason` VARCHAR(190) NULL; `archivedById` INTEGER NULL; `createdById` INTEGER NULL; `updatedAt` DATETIME(3) NULL |
| `tasks` | `linkedId` INTEGER NULL; `notifiedAt` DATETIME(3) NULL; `updatedAt` DATETIME(3) NULL |
| `documents` | `demandLetterId` INTEGER NULL; `domesticCaseId` INTEGER NULL; `placementId` INTEGER NULL; `warrantyCaseId` INTEGER NULL |

**Indexes (5)**

| Table | Index | Columns | Unique |
|---|---|---|---|
| `warranty_cases` | `warranty_cases_replacementCandidateId_idx` | replacementCandidateId |  |
| `documents` | `documents_domesticCaseId_idx` | domesticCaseId |  |
| `documents` | `documents_placementId_idx` | placementId |  |
| `documents` | `documents_demandLetterId_idx` | demandLetterId |  |
| `documents` | `documents_warrantyCaseId_idx` | warrantyCaseId |  |

**Foreign keys (6)**

| Table.column | → References | On delete | On update |
|---|---|---|---|
| `warranty_cases.orderId` | `orders.id` | SET NULL | CASCADE |
| `warranty_cases.domesticCaseId` | `domestic_cases.id` | SET NULL | CASCADE |
| `documents.domesticCaseId` | `domestic_cases.id` | RESTRICT | CASCADE |
| `documents.placementId` | `corporate_placements.id` | RESTRICT | CASCADE |
| `documents.demandLetterId` | `demand_letters.id` | RESTRICT | CASCADE |
| `documents.warrantyCaseId` | `warranty_cases.id` | RESTRICT | CASCADE |

