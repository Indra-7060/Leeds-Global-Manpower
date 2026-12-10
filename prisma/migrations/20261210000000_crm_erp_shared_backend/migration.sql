-- 2026-12 shared CRM/ERP backend. ADDITIVE ONLY: new tables, new optional/defaulted columns, new indexes and foreign keys.
-- No existing column, table or row is changed or removed.

-- AlterTable
ALTER TABLE `activity_log` ADD COLUMN `action` VARCHAR(60) NOT NULL DEFAULT '',
    ADD COLUMN `app` VARCHAR(5) NOT NULL DEFAULT '',
    ADD COLUMN `entityId` VARCHAR(40) NOT NULL DEFAULT '',
    ADD COLUMN `ip` VARCHAR(64) NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `candidate_stages` ADD COLUMN `detail` TEXT NULL,
    ADD COLUMN `userId` INTEGER NULL;

-- AlterTable
ALTER TABLE `candidates` ADD COLUMN `cvIntakeId` INTEGER NULL,
    ADD COLUMN `dateOfBirth` DATE NULL,
    ADD COLUMN `email` VARCHAR(190) NOT NULL DEFAULT '',
    ADD COLUMN `experience` VARCHAR(160) NOT NULL DEFAULT '',
    ADD COLUMN `nationality` VARCHAR(80) NOT NULL DEFAULT '',
    ADD COLUMN `passportExpiry` DATE NULL,
    ADD COLUMN `phone` VARCHAR(40) NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `clients` ADD COLUMN `address` VARCHAR(191) NOT NULL DEFAULT '',
    ADD COLUMN `assignedToId` INTEGER NULL,
    ADD COLUMN `city` VARCHAR(100) NOT NULL DEFAULT '',
    ADD COLUMN `country` VARCHAR(80) NOT NULL DEFAULT '',
    ADD COLUMN `crNo` VARCHAR(60) NOT NULL DEFAULT '',
    ADD COLUMN `createdById` INTEGER NULL,
    ADD COLUMN `crmStatus` VARCHAR(40) NOT NULL DEFAULT '',
    ADD COLUMN `email` VARCHAR(190) NOT NULL DEFAULT '',
    ADD COLUMN `industry` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `isRecruitmentClient` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `phone` VARCHAR(40) NOT NULL DEFAULT '',
    ADD COLUMN `source` VARCHAR(20) NOT NULL DEFAULT '',
    ADD COLUMN `website` VARCHAR(190) NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `cv_intake_items` ADD COLUMN `emailFrom` VARCHAR(190) NOT NULL DEFAULT '',
    ADD COLUMN `emailSubject` VARCHAR(191) NOT NULL DEFAULT '',
    ADD COLUMN `experience` VARCHAR(160) NOT NULL DEFAULT '',
    ADD COLUMN `extracted` JSON NULL,
    ADD COLUMN `fullName` VARCHAR(160) NOT NULL DEFAULT '',
    ADD COLUMN `importedById` INTEGER NULL,
    ADD COLUMN `messageId` VARCHAR(255) NULL,
    ADD COLUMN `nationality` VARCHAR(80) NOT NULL DEFAULT '',
    ADD COLUMN `passportNo` VARCHAR(30) NOT NULL DEFAULT '',
    ADD COLUMN `position` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `reviewedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `finance_entries` ADD COLUMN `agencyOrderId` INTEGER NULL,
    ADD COLUMN `createdById` INTEGER NULL,
    ADD COLUMN `method` VARCHAR(30) NOT NULL DEFAULT '',
    ADD COLUMN `orderId` INTEGER NULL,
    ADD COLUMN `status` VARCHAR(12) NOT NULL DEFAULT 'COMPLETED';

-- AlterTable
ALTER TABLE `interview_entries` ADD COLUMN `salaryOffered` DECIMAL(14, 2) NULL;

-- AlterTable
ALTER TABLE `interviews` ADD COLUMN `assignedPerson` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `assignedToId` INTEGER NULL,
    ADD COLUMN `city` VARCHAR(80) NOT NULL DEFAULT '',
    ADD COLUMN `feedback` TEXT NULL,
    ADD COLUMN `interviewer` VARCHAR(160) NOT NULL DEFAULT '',
    ADD COLUMN `meetingLink` VARCHAR(500) NOT NULL DEFAULT '',
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `orderId` INTEGER NULL,
    ADD COLUMN `otherExpenses` DECIMAL(14, 2) NULL,
    ADD COLUMN `platform` VARCHAR(60) NOT NULL DEFAULT '',
    ADD COLUMN `time` VARCHAR(5) NOT NULL DEFAULT '',
    ADD COLUMN `travelCost` DECIMAL(14, 2) NULL,
    ADD COLUMN `travelFrom` DATE NULL,
    ADD COLUMN `travelTo` DATE NULL,
    ADD COLUMN `type` VARCHAR(10) NOT NULL DEFAULT '',
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `venue` VARCHAR(190) NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `orders` ADD COLUMN `accommodation` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `ageRange` VARCHAR(20) NOT NULL DEFAULT '',
    ADD COLUMN `agencyId` INTEGER NULL,
    ADD COLUMN `contractYears` DECIMAL(4, 1) NULL,
    ADD COLUMN `experience` VARCHAR(160) NOT NULL DEFAULT '',
    ADD COLUMN `foodAllowance` DECIMAL(14, 2) NULL,
    ADD COLUMN `gender` VARCHAR(10) NOT NULL DEFAULT '',
    ADD COLUMN `interviewMode` VARCHAR(10) NOT NULL DEFAULT '',
    ADD COLUMN `interviewRequirements` TEXT NULL,
    ADD COLUMN `jobLocation` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `leadId` INTEGER NULL,
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `orderDate` DATE NULL,
    ADD COLUMN `otherAllowances` VARCHAR(191) NOT NULL DEFAULT '',
    ADD COLUMN `qvcFee` DECIMAL(14, 2) NULL,
    ADD COLUMN `qvcPayer` VARCHAR(20) NOT NULL DEFAULT '',
    ADD COLUMN `ratePerHead` DECIMAL(14, 2) NULL,
    ADD COLUMN `revenueTrigger` VARCHAR(12) NOT NULL DEFAULT 'DEPLOYED',
    ADD COLUMN `salary` DECIMAL(14, 2) NULL,
    ADD COLUMN `title` VARCHAR(191) NOT NULL DEFAULT '',
    ADD COLUMN `transport` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `visaFee` DECIMAL(14, 2) NULL,
    ADD COLUMN `visaPayer` VARCHAR(20) NOT NULL DEFAULT '',
    ADD COLUMN `workCountry` VARCHAR(80) NOT NULL DEFAULT '',
    ADD COLUMN `workingHours` VARCHAR(60) NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `travel_records` ADD COLUMN `airline` VARCHAR(80) NOT NULL DEFAULT '',
    ADD COLUMN `arrivalDate` DATE NULL,
    ADD COLUMN `departureDate` DATE NULL,
    ADD COLUMN `pnr` VARCHAR(20) NOT NULL DEFAULT '',
    ADD COLUMN `route` VARCHAR(80) NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `users` ADD COLUMN `executiveNo` INTEGER NULL,
    ADD COLUMN `failedLogins` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `lastLoginAt` DATETIME(3) NULL,
    ADD COLUMN `lockedUntil` DATETIME(3) NULL,
    ADD COLUMN `mustChangePassword` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `phone` VARCHAR(40) NOT NULL DEFAULT '',
    ADD COLUMN `placeholder` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `territory` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `username` VARCHAR(50) NULL;

-- AlterTable
ALTER TABLE `visits` ADD COLUMN `checkInAt` DATETIME(3) NULL,
    ADD COLUMN `checkInLat` DECIMAL(9, 6) NULL,
    ADD COLUMN `checkInLng` DECIMAL(9, 6) NULL,
    ADD COLUMN `checkOutAt` DATETIME(3) NULL,
    ADD COLUMN `checkOutLat` DECIMAL(9, 6) NULL,
    ADD COLUMN `checkOutLng` DECIMAL(9, 6) NULL,
    ADD COLUMN `contactId` INTEGER NULL,
    ADD COLUMN `discussion` TEXT NULL,
    ADD COLUMN `followUpRemarks` TEXT NULL,
    ADD COLUMN `location` VARCHAR(191) NOT NULL DEFAULT '',
    ADD COLUMN `personMet` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `personMetDesignation` VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN `personMetEmail` VARCHAR(190) NOT NULL DEFAULT '',
    ADD COLUMN `personMetPhone` VARCHAR(40) NOT NULL DEFAULT '',
    ADD COLUMN `purpose` VARCHAR(80) NOT NULL DEFAULT '',
    ADD COLUMN `status` VARCHAR(12) NOT NULL DEFAULT 'COMPLETED',
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `userId` INTEGER NULL;

-- CreateTable
CREATE TABLE `refresh_sessions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `app` VARCHAR(5) NOT NULL,
    `tokenHash` VARCHAR(64) NOT NULL,
    `family` VARCHAR(36) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `revokedAt` DATETIME(3) NULL,
    `replacedBy` INTEGER NULL,
    `userAgent` VARCHAR(255) NOT NULL DEFAULT '',
    `ip` VARCHAR(64) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `refresh_sessions_tokenHash_key`(`tokenHash`),
    INDEX `refresh_sessions_userId_idx`(`userId`),
    INDEX `refresh_sessions_family_idx`(`family`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `password_reset_tokens` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `tokenHash` VARCHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `createdById` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `password_reset_tokens_tokenHash_key`(`tokenHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notifications` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `app` VARCHAR(5) NOT NULL,
    `type` VARCHAR(40) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `body` TEXT NULL,
    `link` VARCHAR(255) NOT NULL DEFAULT '',
    `readAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notifications_userId_readAt_idx`(`userId`, `readAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_attendance` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `userId` INTEGER NOT NULL,
    `workDate` DATE NOT NULL,
    `checkInAt` DATETIME(3) NULL,
    `checkOutAt` DATETIME(3) NULL,
    `checkInLat` DECIMAL(9, 6) NULL,
    `checkInLng` DECIMAL(9, 6) NULL,
    `checkOutLat` DECIMAL(9, 6) NULL,
    `checkOutLng` DECIMAL(9, 6) NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'PRESENT',
    `notes` VARCHAR(191) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `crm_attendance_workspace_workDate_idx`(`workspace`, `workDate`),
    UNIQUE INDEX `crm_attendance_userId_workDate_key`(`userId`, `workDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `client_contacts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `clientId` INTEGER NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `designation` VARCHAR(120) NOT NULL DEFAULT '',
    `phone` VARCHAR(40) NOT NULL DEFAULT '',
    `email` VARCHAR(190) NOT NULL DEFAULT '',
    `isPrimary` BOOLEAN NOT NULL DEFAULT false,
    `notes` VARCHAR(191) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `client_contacts_clientId_idx`(`clientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_follow_ups` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `clientId` INTEGER NOT NULL,
    `visitId` INTEGER NULL,
    `assignedToId` INTEGER NULL,
    `scheduleType` VARCHAR(20) NOT NULL,
    `dueAt` DATETIME(3) NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    `note` VARCHAR(2000) NOT NULL DEFAULT '',
    `outcome` VARCHAR(2000) NOT NULL DEFAULT '',
    `completedAt` DATETIME(3) NULL,
    `notifiedAt` DATETIME(3) NULL,
    `createdById` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `crm_follow_ups_status_dueAt_idx`(`status`, `dueAt`),
    INDEX `crm_follow_ups_assignedToId_status_idx`(`assignedToId`, `status`),
    INDEX `crm_follow_ups_workspace_clientId_idx`(`workspace`, `clientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_leads` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `clientId` INTEGER NOT NULL,
    `visitId` INTEGER NULL,
    `executiveId` INTEGER NULL,
    `title` VARCHAR(191) NOT NULL DEFAULT '',
    `notes` TEXT NULL,
    `transferStatus` VARCHAR(12) NOT NULL DEFAULT 'NOT_SENT',
    `sentAt` DATETIME(3) NULL,
    `transferredAt` DATETIME(3) NULL,
    `lastError` TEXT NULL,
    `returnedReason` VARCHAR(2000) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `crm_leads_workspace_transferStatus_idx`(`workspace`, `transferStatus`),
    UNIQUE INDEX `crm_leads_workspace_code_key`(`workspace`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_lead_requirements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `leadId` INTEGER NULL,
    `visitId` INTEGER NULL,
    `clientId` INTEGER NOT NULL,
    `orderId` INTEGER NULL,
    `trade` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `nationality` VARCHAR(80) NOT NULL DEFAULT '',
    `gender` VARCHAR(10) NOT NULL DEFAULT '',
    `salary` DECIMAL(14, 2) NULL,
    `foodAllowance` DECIMAL(14, 2) NULL,
    `accommodation` VARCHAR(120) NOT NULL DEFAULT '',
    `transport` VARCHAR(120) NOT NULL DEFAULT '',
    `contractYears` DECIMAL(4, 1) NULL,
    `workCountry` VARCHAR(80) NOT NULL DEFAULT 'Qatar',
    `notes` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `crm_lead_requirements_orderId_key`(`orderId`),
    INDEX `crm_lead_requirements_leadId_idx`(`leadId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `lead_conversions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `leadId` INTEGER NOT NULL,
    `clientId` INTEGER NOT NULL,
    `convertedById` INTEGER NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'SUCCESS',
    `error` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `lead_conversions_leadId_key`(`leadId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `lead_transfer_events` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `leadId` INTEGER NOT NULL,
    `action` VARCHAR(20) NOT NULL,
    `status` VARCHAR(12) NOT NULL,
    `message` TEXT NULL,
    `userId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `lead_transfer_events_leadId_idx`(`leadId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `file_objects` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `storageKey` VARCHAR(190) NOT NULL,
    `originalName` VARCHAR(191) NOT NULL,
    `mime` VARCHAR(100) NOT NULL,
    `size` INTEGER NOT NULL,
    `sha256` VARCHAR(64) NOT NULL,
    `uploadedById` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `file_objects_storageKey_key`(`storageKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `documents` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `category` VARCHAR(40) NOT NULL,
    `title` VARCHAR(191) NOT NULL DEFAULT '',
    `fileId` INTEGER NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `isCurrent` BOOLEAN NOT NULL DEFAULT true,
    `status` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    `expiryDate` DATE NULL,
    `verifiedById` INTEGER NULL,
    `verifiedAt` DATETIME(3) NULL,
    `note` VARCHAR(191) NOT NULL DEFAULT '',
    `uploadedById` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `clientId` INTEGER NULL,
    `visitId` INTEGER NULL,
    `orderId` INTEGER NULL,
    `candidateId` INTEGER NULL,
    `cvIntakeId` INTEGER NULL,

    INDEX `documents_candidateId_category_idx`(`candidateId`, `category`),
    INDEX `documents_clientId_idx`(`clientId`),
    INDEX `documents_orderId_idx`(`orderId`),
    INDEX `documents_visitId_idx`(`visitId`),
    INDEX `documents_workspace_expiryDate_idx`(`workspace`, `expiryDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `visa_quotas` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `clientId` INTEGER NOT NULL,
    `orderId` INTEGER NULL,
    `visaNo` VARCHAR(60) NOT NULL DEFAULT '',
    `nationality` VARCHAR(80) NOT NULL DEFAULT '',
    `trade` VARCHAR(191) NOT NULL DEFAULT '',
    `gender` VARCHAR(10) NOT NULL DEFAULT '',
    `quantity` INTEGER NOT NULL,
    `used` INTEGER NOT NULL DEFAULT 0,
    `issueDate` DATE NULL,
    `expiryDate` DATE NULL,
    `notes` VARCHAR(191) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `visa_quotas_workspace_clientId_idx`(`workspace`, `clientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cv_submissions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `orderId` INTEGER NOT NULL,
    `clientId` INTEGER NOT NULL,
    `submittedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `method` VARCHAR(20) NOT NULL DEFAULT 'Email',
    `status` VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED',
    `notes` VARCHAR(2000) NOT NULL DEFAULT '',
    `createdById` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `cv_submissions_orderId_idx`(`orderId`),
    UNIQUE INDEX `cv_submissions_workspace_code_key`(`workspace`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `cv_submission_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `submissionId` INTEGER NOT NULL,
    `candidateId` INTEGER NOT NULL,
    `decision` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    `note` VARCHAR(191) NOT NULL DEFAULT '',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `cv_submission_items_submissionId_candidateId_key`(`submissionId`, `candidateId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `candidate_process` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `candidateId` INTEGER NOT NULL,
    `interviewDate` DATE NULL,
    `interviewStatus` VARCHAR(12) NOT NULL DEFAULT '',
    `offerDate` DATE NULL,
    `offerStatus` VARCHAR(12) NOT NULL DEFAULT '',
    `medicalDate` DATE NULL,
    `medicalStatus` VARCHAR(12) NOT NULL DEFAULT '',
    `qvcDate` DATE NULL,
    `qvcStatus` VARCHAR(12) NOT NULL DEFAULT '',
    `visaDate` DATE NULL,
    `visaNo` VARCHAR(60) NOT NULL DEFAULT '',
    `visaStatus` VARCHAR(12) NOT NULL DEFAULT '',
    `rpDate` DATE NULL,
    `rpNo` VARCHAR(60) NOT NULL DEFAULT '',
    `rpStatus` VARCHAR(12) NOT NULL DEFAULT '',
    `ticketDate` DATE NULL,
    `ticketStatus` VARCHAR(12) NOT NULL DEFAULT '',
    `arrivalDate` DATE NULL,
    `arrivalStatus` VARCHAR(12) NOT NULL DEFAULT '',
    `deployedDate` DATE NULL,
    `deployedStatus` VARCHAR(12) NOT NULL DEFAULT '',
    `currentStep` VARCHAR(20) NOT NULL DEFAULT 'INTERVIEW',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `candidate_process_candidateId_key`(`candidateId`),
    INDEX `candidate_process_workspace_currentStep_idx`(`workspace`, `currentStep`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `agency_orders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `agencyId` INTEGER NOT NULL,
    `orderId` INTEGER NULL,
    `clientId` INTEGER NULL,
    `quantity` INTEGER NOT NULL,
    `feePerHead` DECIMAL(14, 2) NOT NULL,
    `otherCharges` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `currency` VARCHAR(3) NOT NULL DEFAULT 'QAR',
    `status` VARCHAR(20) NOT NULL DEFAULT 'OPEN',
    `orderDate` DATE NULL,
    `notes` TEXT NULL,
    `createdById` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `agency_orders_workspace_code_key`(`workspace`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `clients_workspace_isRecruitmentClient_idx` ON `clients`(`workspace`, `isRecruitmentClient`);

-- CreateIndex
CREATE UNIQUE INDEX `cv_intake_items_messageId_key` ON `cv_intake_items`(`messageId`);

-- CreateIndex
CREATE INDEX `finance_entries_agencyOrderId_idx` ON `finance_entries`(`agencyOrderId`);

-- CreateIndex
CREATE UNIQUE INDEX `users_username_key` ON `users`(`username`);

-- CreateIndex
CREATE UNIQUE INDEX `users_executiveNo_key` ON `users`(`executiveNo`);

-- CreateIndex
CREATE INDEX `visits_userId_date_idx` ON `visits`(`userId`, `date`);

-- CreateIndex
CREATE INDEX `visits_status_idx` ON `visits`(`status`);

-- AddForeignKey
ALTER TABLE `clients` ADD CONSTRAINT `clients_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `clients` ADD CONSTRAINT `clients_assignedToId_fkey` FOREIGN KEY (`assignedToId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `visits` ADD CONSTRAINT `visits_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `visits` ADD CONSTRAINT `visits_contactId_fkey` FOREIGN KEY (`contactId`) REFERENCES `client_contacts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_leadId_fkey` FOREIGN KEY (`leadId`) REFERENCES `crm_leads`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_agencyId_fkey` FOREIGN KEY (`agencyId`) REFERENCES `agencies`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `candidates` ADD CONSTRAINT `candidates_cvIntakeId_fkey` FOREIGN KEY (`cvIntakeId`) REFERENCES `cv_intake_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `interviews` ADD CONSTRAINT `interviews_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `finance_entries` ADD CONSTRAINT `finance_entries_agencyOrderId_fkey` FOREIGN KEY (`agencyOrderId`) REFERENCES `agency_orders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `finance_entries` ADD CONSTRAINT `finance_entries_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `refresh_sessions` ADD CONSTRAINT `refresh_sessions_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `password_reset_tokens` ADD CONSTRAINT `password_reset_tokens_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_attendance` ADD CONSTRAINT `crm_attendance_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `client_contacts` ADD CONSTRAINT `client_contacts_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_follow_ups` ADD CONSTRAINT `crm_follow_ups_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_follow_ups` ADD CONSTRAINT `crm_follow_ups_visitId_fkey` FOREIGN KEY (`visitId`) REFERENCES `visits`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_follow_ups` ADD CONSTRAINT `crm_follow_ups_assignedToId_fkey` FOREIGN KEY (`assignedToId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_leads` ADD CONSTRAINT `crm_leads_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_leads` ADD CONSTRAINT `crm_leads_visitId_fkey` FOREIGN KEY (`visitId`) REFERENCES `visits`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_leads` ADD CONSTRAINT `crm_leads_executiveId_fkey` FOREIGN KEY (`executiveId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_lead_requirements` ADD CONSTRAINT `crm_lead_requirements_leadId_fkey` FOREIGN KEY (`leadId`) REFERENCES `crm_leads`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_lead_requirements` ADD CONSTRAINT `crm_lead_requirements_visitId_fkey` FOREIGN KEY (`visitId`) REFERENCES `visits`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_lead_requirements` ADD CONSTRAINT `crm_lead_requirements_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `crm_lead_requirements` ADD CONSTRAINT `crm_lead_requirements_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lead_conversions` ADD CONSTRAINT `lead_conversions_leadId_fkey` FOREIGN KEY (`leadId`) REFERENCES `crm_leads`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lead_conversions` ADD CONSTRAINT `lead_conversions_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lead_conversions` ADD CONSTRAINT `lead_conversions_convertedById_fkey` FOREIGN KEY (`convertedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lead_transfer_events` ADD CONSTRAINT `lead_transfer_events_leadId_fkey` FOREIGN KEY (`leadId`) REFERENCES `crm_leads`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `lead_transfer_events` ADD CONSTRAINT `lead_transfer_events_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `file_objects` ADD CONSTRAINT `file_objects_uploadedById_fkey` FOREIGN KEY (`uploadedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_fileId_fkey` FOREIGN KEY (`fileId`) REFERENCES `file_objects`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_verifiedById_fkey` FOREIGN KEY (`verifiedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_visitId_fkey` FOREIGN KEY (`visitId`) REFERENCES `visits`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_candidateId_fkey` FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_cvIntakeId_fkey` FOREIGN KEY (`cvIntakeId`) REFERENCES `cv_intake_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `visa_quotas` ADD CONSTRAINT `visa_quotas_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `visa_quotas` ADD CONSTRAINT `visa_quotas_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cv_submissions` ADD CONSTRAINT `cv_submissions_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cv_submissions` ADD CONSTRAINT `cv_submissions_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cv_submission_items` ADD CONSTRAINT `cv_submission_items_submissionId_fkey` FOREIGN KEY (`submissionId`) REFERENCES `cv_submissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `cv_submission_items` ADD CONSTRAINT `cv_submission_items_candidateId_fkey` FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `candidate_process` ADD CONSTRAINT `candidate_process_candidateId_fkey` FOREIGN KEY (`candidateId`) REFERENCES `candidates`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `agency_orders` ADD CONSTRAINT `agency_orders_agencyId_fkey` FOREIGN KEY (`agencyId`) REFERENCES `agencies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `agency_orders` ADD CONSTRAINT `agency_orders_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `agency_orders` ADD CONSTRAINT `agency_orders_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
