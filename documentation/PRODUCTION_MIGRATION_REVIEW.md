# Production migration review — 2026-12-11

> Review only. **No command in this document has been run against production.** Every production step needs the owner's
> explicit approval (Gate 1 in `VERCEL_DEPLOYMENT_GUIDE.md` §4). The detailed table-by-table listing of the SQL is in
> `RELEASE_MIGRATIONS.md`, and the full Gate 1 procedure (encrypted backup, restore test, fingerprint, RU budget) is in
> `VERCEL_DEPLOYMENT_GUIDE.md` §4.0–4.x. This document re-checks both against the current branch and lists the risks.

## 1. Migrations

All migrations are in `prisma/migrations/`, provider MySQL. Production is TiDB Cloud (MySQL-compatible).

| # | Migration | Lines | On `main` (production)? | sha256 (first 12) |
|---|---|---|---|---|
| 1 | `20261105000000_init` | 361 | yes | e97a620305ef |
| 2 | `20261106000000_v8_modules` | 326 | yes | 556a7a4ac4ae |
| 3 | `20261107000000_v8_segments_agencies` | 35 | yes | 6caca54825de |
| 4 | `20261108000000_role_access` | 11 | yes | 9b345fe5923e |
| 5 | `20261109000000_stored_files` | 12 | yes | b561d6ac6a02 |
| 6 | `20261210000000_crm_erp_shared_backend` | 658 | **new** | 039d317d1d15 |
| 7 | `20261211000000_legacy_imports` | 18 | **new** | c5e47a4f9665 |
| 8 | `20261212000000_manual_archive_cancel` | 18 | **new** | 86dd0ddc1ecc |
| 9 | `20261213000000_v4_modules_additive` | 113 | **new** | f8dbe732e9c4 |

- `git diff origin/main -- prisma/migrations` shows **only additions**: migrations 1–5 are byte-identical to `main`, so their checksums in production's `_prisma_migrations` still match.
- The sha256 of migration 6 matches the value recorded in `RELEASE_MIGRATIONS.md`.

## 2. Mechanical safety scan (re-run 2026-12-11; migrations and schema unchanged in commit `adf861b`)

| Check | Result |
|---|---|
| `DROP` / `TRUNCATE` / `DELETE` / `UPDATE` / `RENAME` statements | **0** in all 9 files |
| `MODIFY COLUMN` / `CHANGE COLUMN` (type changes) | **0** |
| `ADD COLUMN … NOT NULL` without `DEFAULT` | **0**: existing rows stay valid |
| Unique index / foreign key on a column that already holds data | none, per `RELEASE_MIGRATIONS.md`; all are on new tables or new, empty columns |
| Schema changes in this testing round | **none**: `prisma validate` OK; `prisma migrate status` up to date; `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma` → "No difference detected." |
| `npm run build` runs migrations | no (only `prisma generate` + `next build`) |

**Conclusion:** the four new migrations are additive only. They create new tables and add nullable or defaulted columns, indexes and foreign keys. They do not change or remove existing data. The local rehearsal recorded in `RELEASE_MIGRATIONS.md` confirmed:
- all 35 tables were identical before and after;
- the current live code (`main`) kept passing its own suites on the upgraded schema.

So the live site keeps working between the migration and the deployment, and rolling back the app needs no database rollback.

## 3. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| TiDB-specific incompatibility in a statement form | Low: the same statement forms (CREATE TABLE, ADD COLUMN, FK, index) were applied to production by migrations 1–5 | The guide's restore test (§4.5) loads the dump into **local MySQL 8.4**: it proves the backup is usable, not TiDB compatibility. Optional extra step (separate approval: it creates a new instance): restore the dump into a scratch TiDB Starter instance and run `migrate deploy` there first |
| Request-Unit quota exhausted during backup + migration (Starter plan, spending limit 0) | Medium at month end | RU budget go / no-go formula in the guide §4.1; run early in the month |
| Partial apply (connection lost mid-migration) | Low | Prisma records each migration separately; re-running `migrate deploy` continues. If a migration is marked failed: `prisma migrate resolve` after inspection, **never** `migrate reset` |
| Wrong database targeted | Low, high impact | Commands below take `DATABASE_URL` from a hidden `read -rs` prompt (never a file or the command line); the guide's step 4.0 checks branch / commit; `migrate status` is run first and must list exactly migrations 6–9 as pending |
| Storage growth (new tables, `stored_files` blobs) vs the 5 GiB Starter limit | Low now | Watch row storage in the console after go-live |
| Express API started against production before the migration | n/a | The API is not deployed (decision #20); deploy order below |

## 4. Prepared commands (NOT executed — for the owner's review)

These are the commands already written and checked in `VERCEL_DEPLOYMENT_GUIDE.md` §4. They are repeated here in order, with
their stop conditions left in the guide. Run from `~/Desktop/Leeds-Global-Manpower` on the reviewed commit. The connection string
is entered hidden and never typed on the command line or printed.

1. **Backup** (guide §4.3). The password is asked for; `<host>`, `<prefix>.<user>` and `<database>` come from the TiDB Connect dialog:

   ```bash
   /opt/homebrew/opt/mysql@8.4/bin/mysqldump --host=<host> --port=4000 --user='<prefix>.<user>' -p --ssl-mode=VERIFY_IDENTITY --ssl-ca=/etc/ssl/cert.pem --single-transaction --hex-blob --default-character-set=utf8mb4 --set-gtid-purged=OFF --column-statistics=0 --no-tablespaces <database> > /Volumes/LGMRelease/lgm-prod-dump.sql
   ```

2. **Connection for the Node / Prisma tools.** Paste the Vercel Production `DATABASE_URL` when asked; it stays hidden:

   ```bash
   read -rs "DATABASE_URL?Production DATABASE_URL (hidden): "
   ```

   ```bash
   export DATABASE_URL
   ```

3. **Pre-check.** It must list exactly the four new migrations (6–9) as not yet applied, and nothing else:

   ```bash
   npx prisma migrate status
   ```

4. **Fingerprints** (two different files, as in the guide): `prod-snapshot-1.json` is taken with the backup (guide §4.4) and
   compared with the local restore (§4.5); `prod-before-migration.json` is taken right before the migration (§4.8 step 3):

   ```bash
   npx tsx scripts/release/db-fingerprint.mts snapshot /Volumes/LGMRelease/prod-before-migration.json
   ```

5. **Apply.** Only `migrate deploy`; never `migrate dev`, `migrate reset` or `db push` on production:

   ```bash
   npx prisma migrate deploy
   ```

6. **Verify.** Expect all pre-existing tables identical, "Database schema is up to date!" and "No difference detected.":

   ```bash
   npx tsx scripts/release/db-fingerprint.mts compare /Volumes/LGMRelease/prod-before-migration.json
   ```

   ```bash
   npx prisma migrate status
   ```

   ```bash
   npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma
   ```

7. **End the session's access:**

   ```bash
   unset DATABASE_URL
   ```

The restore test of the dump into a scratch database (guide §4.4) comes between steps 1 and 3. Never use *Generate / Reset
password* in the Connect dialog: it breaks the live site.

## 5. Rollback

- **Application:** redeploy the previous Vercel deployment. Rollback needs no database change, because the migrations are additive and the old code runs on the new schema (rehearsed).
- **Database:** only if data was damaged, which the additive migrations cannot do. The backup is the dump
  `/Volumes/LGMRelease/lgm-prod-dump.sql` (or `lgm-prod-dump-2.sql` if a fresh dump was taken before the migration, guide §4.8);
  `prod-before-migration.json` is a fingerprint (counts and hashes), **not** a backup and cannot be restored. The dump is restored
  into a **new** database or instance and checked with the fingerprint first (guide §4.9); switching the live site to it is a
  Vercel environment change. A restore loses anything entered after the backup, so each step needs a separate approval.

## 6. Not to run (destructive; refused in this audit)

`prisma migrate reset`, `prisma db push --accept-data-loss`, `npm run test:db`, `npm run test:v8`, any seed or importer against
production, `Clear Workspace` / `Clear All Finance` in the live workspace.
