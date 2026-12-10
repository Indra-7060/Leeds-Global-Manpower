-- Legacy localStorage importer trace table. ADDITIVE ONLY: one new table; no existing table, column or row is changed.

-- CreateTable
CREATE TABLE `legacy_imports` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `workspace` VARCHAR(10) NOT NULL,
    `source` VARCHAR(10) NOT NULL,
    `kind` VARCHAR(30) NOT NULL,
    `legacyId` VARCHAR(80) NOT NULL,
    `entity` VARCHAR(30) NOT NULL,
    `entityId` INTEGER NOT NULL,
    `importedById` INTEGER NULL,
    `importedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `legacy_imports_entity_entityId_idx`(`entity`, `entityId`),
    UNIQUE INDEX `legacy_imports_workspace_source_kind_legacyId_key`(`workspace`, `source`, `kind`, `legacyId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
