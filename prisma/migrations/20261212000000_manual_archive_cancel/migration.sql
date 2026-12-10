-- Priority 1 manual functionality. ADDITIVE ONLY: new NULLABLE columns; no existing column, index or row is changed or dropped.

-- Company archive (clients)
ALTER TABLE `clients` ADD COLUMN `archivedAt` DATETIME(3) NULL,
    ADD COLUMN `archivedById` INTEGER NULL,
    ADD COLUMN `archiveReason` VARCHAR(190) NULL;

-- Agency archive
ALTER TABLE `agencies` ADD COLUMN `archivedAt` DATETIME(3) NULL,
    ADD COLUMN `archivedById` INTEGER NULL,
    ADD COLUMN `archiveReason` VARCHAR(190) NULL;

-- Finance entry edit / cancel trail
ALTER TABLE `finance_entries` ADD COLUMN `updatedAt` DATETIME(3) NULL,
    ADD COLUMN `updatedById` INTEGER NULL,
    ADD COLUMN `cancelledAt` DATETIME(3) NULL,
    ADD COLUMN `cancelledById` INTEGER NULL,
    ADD COLUMN `cancelReason` VARCHAR(190) NULL;
