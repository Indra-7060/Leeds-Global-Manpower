-- V6.14 registers (client prototype Leads_ERP_V6_14.html): one new table, additive only. No existing table or row is changed.
-- CreateTable
CREATE TABLE `v6_records` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `register` VARCHAR(60) NOT NULL,
    `key` VARCHAR(190) NULL,
    `data` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `createdById` INTEGER NULL,
    `archivedAt` DATETIME(3) NULL,
    `archivedById` INTEGER NULL,
    `archiveReason` VARCHAR(190) NULL,

    INDEX `v6_records_workspace_register_archivedAt_idx`(`workspace`, `register`, `archivedAt`),
    UNIQUE INDEX `v6_records_workspace_register_key_key`(`workspace`, `register`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
