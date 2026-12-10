-- V4 modules (Domestic, Corporate, Contracts, Warranty, Demand letters, Service fees, Tickets, Tasks): additive, nullable columns only.
-- New document owners use ON DELETE RESTRICT so a record with documents cannot be hard-deleted.
-- AlterTable
ALTER TABLE `demand_letters` ADD COLUMN `archiveReason` VARCHAR(190) NULL,
    ADD COLUMN `archivedAt` DATETIME(3) NULL,
    ADD COLUMN `archivedById` INTEGER NULL,
    ADD COLUMN `createdById` INTEGER NULL,
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `travel_records` ADD COLUMN `createdById` INTEGER NULL,
    ADD COLUMN `flightNo` VARCHAR(20) NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `warranty_cases` ADD COLUMN `archiveReason` VARCHAR(190) NULL,
    ADD COLUMN `archivedAt` DATETIME(3) NULL,
    ADD COLUMN `archivedById` INTEGER NULL,
    ADD COLUMN `claimType` VARCHAR(20) NULL,
    ADD COLUMN `complaintDate` DATE NULL,
    ADD COLUMN `createdById` INTEGER NULL,
    ADD COLUMN `domesticCaseId` INTEGER NULL,
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `orderId` INTEGER NULL,
    ADD COLUMN `replacementCandidateId` INTEGER NULL,
    ADD COLUMN `resolution` VARCHAR(2000) NULL,
    ADD COLUMN `resolvedAt` DATE NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `domestic_cases` ADD COLUMN `archiveReason` VARCHAR(190) NULL,
    ADD COLUMN `archivedAt` DATETIME(3) NULL,
    ADD COLUMN `archivedById` INTEGER NULL,
    ADD COLUMN `createdById` INTEGER NULL,
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NULL,
    ADD COLUMN `workerName` VARCHAR(160) NULL,
    ADD COLUMN `workerPassport` VARCHAR(30) NULL;

-- AlterTable
ALTER TABLE `corporate_vacancies` ADD COLUMN `archiveReason` VARCHAR(190) NULL,
    ADD COLUMN `archivedAt` DATETIME(3) NULL,
    ADD COLUMN `archivedById` INTEGER NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `corporate_placements` ADD COLUMN `archiveReason` VARCHAR(190) NULL,
    ADD COLUMN `archivedAt` DATETIME(3) NULL,
    ADD COLUMN `archivedById` INTEGER NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `service_fee_terms` ADD COLUMN `archiveReason` VARCHAR(190) NULL,
    ADD COLUMN `archivedAt` DATETIME(3) NULL,
    ADD COLUMN `archivedById` INTEGER NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `service_fee_invoices` ADD COLUMN `cancelReason` VARCHAR(190) NULL,
    ADD COLUMN `cancelledAt` DATETIME(3) NULL,
    ADD COLUMN `cancelledById` INTEGER NULL;

-- AlterTable
ALTER TABLE `contracts` ADD COLUMN `archiveReason` VARCHAR(190) NULL,
    ADD COLUMN `archivedById` INTEGER NULL,
    ADD COLUMN `createdById` INTEGER NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `tasks` ADD COLUMN `linkedId` INTEGER NULL,
    ADD COLUMN `notifiedAt` DATETIME(3) NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `documents` ADD COLUMN `demandLetterId` INTEGER NULL,
    ADD COLUMN `domesticCaseId` INTEGER NULL,
    ADD COLUMN `placementId` INTEGER NULL,
    ADD COLUMN `warrantyCaseId` INTEGER NULL;

-- CreateIndex
CREATE INDEX `warranty_cases_replacementCandidateId_idx` ON `warranty_cases`(`replacementCandidateId`);

-- CreateIndex
CREATE INDEX `documents_domesticCaseId_idx` ON `documents`(`domesticCaseId`);

-- CreateIndex
CREATE INDEX `documents_placementId_idx` ON `documents`(`placementId`);

-- CreateIndex
CREATE INDEX `documents_demandLetterId_idx` ON `documents`(`demandLetterId`);

-- CreateIndex
CREATE INDEX `documents_warrantyCaseId_idx` ON `documents`(`warrantyCaseId`);

-- AddForeignKey
ALTER TABLE `warranty_cases` ADD CONSTRAINT `warranty_cases_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `warranty_cases` ADD CONSTRAINT `warranty_cases_domesticCaseId_fkey` FOREIGN KEY (`domesticCaseId`) REFERENCES `domestic_cases`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_domesticCaseId_fkey` FOREIGN KEY (`domesticCaseId`) REFERENCES `domestic_cases`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_placementId_fkey` FOREIGN KEY (`placementId`) REFERENCES `corporate_placements`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_demandLetterId_fkey` FOREIGN KEY (`demandLetterId`) REFERENCES `demand_letters`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_warrantyCaseId_fkey` FOREIGN KEY (`warrantyCaseId`) REFERENCES `warranty_cases`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

