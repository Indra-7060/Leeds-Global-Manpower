# Vercel deployment guide and release procedure

> **Status (2026-12-11):** `origin/development` is at `ccb853c` (release-preparation commit). Three later commits are local only,
> not pushed: `d434002`, `010fb34`, `adf861b` (release candidate). **Nothing is merged into `main`, nothing is deployed, the
> production database is untouched**, and no Vercel setting or environment variable was changed.
> Phase 1 = the Next.js website only. The Express API and the Marketing CRM / Recruitment ERP websites are a later phase (section 6).

## 1. Verified configuration
| Item | Value | Verified by |
|---|---|---|
| Vercel project | `leeds-global-manpower-ebd5` (team `indragawade-4854s-projects`), the live site | Owner, dashboard |
| Second project `leeds-global-manpower` | Not found by the owner. GitHub shows it **did** deploy `main` (`a8a7b18`) on 2026-11-11 next to `-ebd5`. | GitHub commit statuses |
| Production Branch / Git repository | `main` / `Indra-7060/Leeds-Global-Manpower` — correct | Owner |
| Current production deployment | `main` @ `a8a7b18`, Ready, 2026-11-11 | Owner + GitHub status |
| `DATABASE_URL`, `SESSION_SECRET`, `DATA_KEY` | Scoped to **Production only** (not Preview) | Owner |
| `STORAGE_DRIVER` | Not set. **Correct as is:** on Vercel the code defaults to `db` (`src/lib/repo/contracts.ts:21`). Setting it to `db` would only make that explicit; never `disk` on Vercel. | Code |
| Deployment Protection | Standard Protection | Owner |
| `development` deployments | Disabled by `vercel.json` (`git.deploymentEnabled.development = false`); the push of `e8bc797` created **no** deployment | GitHub commit statuses |
| Environment variables the new code reads | Same nine names as `main` (`DATABASE_URL`, `SESSION_SECRET`, `DATA_KEY`, `STORAGE_DRIVER`, `STORAGE_DIR`, `DB_POOL`, `DB_CONNECT_TIMEOUT_MS`, `NODE_ENV`, `VERCEL`) — **nothing new to configure** | Code diff |
| Build | Clean checkout of `development` → `npm ci` → `npm run build`: OK, 43 pages (same steps as Vercel). The build runs **no** migrations or seeds. | Local run |
| Database | **TiDB Cloud Starter, free plan** (spending limit 0), TLS mandatory — confirmed by the owner | Code |

**Open before the merge:** confirm `leeds-global-manpower` is really gone (Vercel team switcher, and GitHub → repository
Settings → GitHub Apps → Vercel → repository access). If it still exists anywhere, a merge into `main` deploys it too.

## 2. Preview isolation (why a preview cannot reach production data)
1. The production secrets exist only in the Production environment, so any preview has no database and no keys and fails safely.
2. `development` builds nothing (including a pull request from `development` to `main`).
3. Previews of any other branch are behind Standard Protection (Vercel sign-in).
4. Rule: never add `DATABASE_URL` / `DATA_KEY` / `SESSION_SECRET` to the Preview scope. A preview database, if ever wanted, must be a separate database.

## 3. What this release changes for the live site
Full diff `origin/main` (`a8a7b18`) → `adf861b` on 2026-12-11: 280 files (226 added, 48 modified, 6 deleted), 19 commits; recount at Gate 2. Vercel builds only the Next.js app: 51 changed files in `src/` (43: 3 added, 39 modified, 1 deleted),
`prisma/` (5: the 4 new migrations + `schema.prisma`), `package.json`, `tsconfig.json` and `vercel.json`, plus `package-lock.json`
(`zod` removed from the root), **52 in total**; 5 unused template images removed from `public/`. `server/`, `apps/`, `tests/`, `documentation/`
are in the repository but are not built or served by Vercel.

| # | Change visible to users | Effect on today's production data |
|---|---|---|
| 1 | **The new code needs the four migrations** (sign-in and every page read `users.placeholder` / `mustChangePassword`; sign-in writes `users.failedLogins` / `lockedUntil` / `lastLoginAt`; a password change or reset writes `refresh_sessions` — all created by `20261210000000_crm_erp_shared_backend`). Deploying before migrating would break every page. | Order fixed below: migrate first, deploy second |
| 2 | **Everyone signs in again once** (session cookie now carries a password version) | All users |
| 3 | Changing your password signs out your other sessions; a password change/reset, deactivation or deletion ends existing sessions | — |
| 4 | Accounts with the CRM/ERP roles (`mkt_*`, `rec_*`) cannot sign in to this site | None expected: the site has roles `md`, `nitija`, `staff` only (checked in gate 1) |
| 5 | A deposit with *Proposed* or *Approved* allocations becomes read-only in Finance (edit/delete hidden and refused); cancelled entries read-only | Existing allocated deposits are affected |
| 6 | A candidate created from a CV-intake item can no longer be deleted here (same rule as the ERP, which keeps the CV origin) | Existing such candidates are affected |
| 7 | Deletes of clients, orders, candidates, visits, CV items, demand letters, sponsor cases, warranties, placements, vacancies and agencies are refused while CRM/ERP records depend on them, with a plain message | None today (CRM/ERP tables are new and empty) |
| 8 | Service fees: cancelled invoices / archived agreements shown as such, read-only, left out of pickers; demand letters can be archived/filtered | None today |
| 9 | Contract Library archive now records who archived and a default reason; restore clears them | — |
| 10 | "Clear workspace" also clears the CRM/ERP tables of that workspace (needed because of their foreign keys); it still never touches the other workspace | None today. The A2 policy question on Clear Workspace stays open. |
| 11 | Sign-in: 5 wrong passwords lock the account for 15 minutes (shared with the ERP / CRM, same database columns); at most 20 attempts per IP address per 15 minutes per server instance; placeholder accounts cannot sign in | Counters start at 0 after the migration |
| 12 | A password change or reset here also ends that user's ERP / CRM sign-ins (only relevant once those apps are deployed) | — |
| 13 | Role dashboards, activity feeds without money / contract / user rows for staff, and view-only screens that hide add / edit / delete controls when the MD sets a module to View only | Display only; no data changed |
| 14 | Reports and exports follow Roles & Access: a report is refused (and its button not offered) when the MD has closed a module whose records it shows; the same applies to report previews, AI-Reports results and the Master Report screen (G1–G3) | Display / download only. Standard levels unchanged — every report a role could run before still runs |
| 15 | Money inside operational screens (domestic balances and fee agreements, refund claims, placement-fee buttons and reminders, money pickers) is left out when the MD closes its money module for the Admin Manager (G6) | Display only; no data changed |

Totals, dashboards and reports are unchanged (client decision A1 still open).

## 4. Release procedure — three approval gates
Nothing below runs without the owner's explicit approval at that gate. Production credentials are used **only by the owner on
their own Mac**, typed into a hidden prompt; they are never pasted into a chat, written to a file in the repository, put on a
command line, or saved in shell history.

**Database: TiDB Cloud Starter, free plan (spending limit 0) — confirmed by the owner.** These steps are for that plan only.
Checked against the TiDB Cloud documentation on 2026-12-11:
[backup & restore](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/),
[TLS](https://docs.pingcap.com/tidbcloud/secure-connections-to-serverless-clusters/),
[public endpoint](https://docs.pingcap.com/tidbcloud/connect-via-standard-connection-serverless/),
[limitations and quota](https://docs.pingcap.com/tidbcloud/serverless-limitations/),
[Starter pricing / Request Units](https://www.pingcap.com/tidb-cloud-starter-pricing-details/),
[export](https://docs.pingcap.com/tidbcloud/serverless-export/),
[START TRANSACTION](https://docs.pingcap.com/tidb/stable/sql-statement-start-transaction/),
[SAVEPOINT](https://docs.pingcap.com/tidb/stable/sql-statement-savepoint/),
[LOCK TABLES](https://docs.pingcap.com/tidb/stable/sql-statement-lock-tables-and-unlock-tables/),
[FLUSH TABLES](https://docs.pingcap.com/tidb/stable/sql-statement-flush-tables/).

| Starter Free fact (documentation) | What it means here |
|---|---|
| Automatic backup once a day at a fixed time, kept **1 day**; **no manual backups**; restore only into a **new** instance, without users/passwords | The provider backup cannot be taken on demand and can be up to a day old. **The encrypted `mysqldump` (4.3), kept outside TiDB Cloud, is the release backup.** |
| TLS is **mandatory**; TLS 1.2 / 1.3 only; certificates from Let's Encrypt; macOS root store **`/etc/ssl/cert.pem`** | Every `mysql` / `mysqldump` command uses `--ssl-mode=VERIFY_IDENTITY --ssl-ca=/etc/ssl/cert.pem` (the CLI example in the Connect dialog). The Node / Prisma tools verify the certificate against Node's built-in root list (`sslaccept=strict`). |
| The client IP must be allowed by the public endpoint's **firewall rules** | Checked in 4.1. Changing the rules is a production setting change, not part of this procedure |
| Free quota: **50 million Request Units (RU) per month**, 5 GiB row storage. Used up → **new connections are refused** until the next month, existing ones are throttled | The live site would stop accepting sign-ins. The RU budget in 4.1 decides whether the procedure may start |
| RU rates (approximate, per the pricing page): **1 KiB of data sent over the public endpoint = 1 RU**; 64 KiB read = 1 RU; 3 ms SQL CPU = 1 RU; 2 KiB written = 1 RU | Reading the whole database over the internet costs about **1 RU per KiB transferred**, so every full read (dump, fingerprint) costs roughly its transfer size in KiB |
| A transaction may not last longer than **30 minutes**; a connection open longer than 30 minutes may be dropped; idle timeout 340 s | The dump is one transaction and must finish within 30 minutes |
| `START TRANSACTION` in TiDB *is* a consistent snapshot; `SAVEPOINT` exists (TiDB ≥ 6.2); `LOCK TABLES` cannot be enabled on Starter; `FLUSH TABLES` has no effect | `mysqldump --single-transaction` (snapshot transaction + savepoints) is the consistent route; any lock-based option (`--lock-tables`, `--lock-all-tables`, `--source-data`) must not be used |
| TiDB names mysqldump and Dumpling as possible tools but recommends its own export; it lists no mysqldump options | The options below are MySQL client options checked on this Mac's 8.4 client. **Their behaviour against TiDB is proven only by the first run** (stop conditions), the checksum, the local restore and the fingerprint comparison |

**Three kinds of step** (each step is labelled):
* **[LOCAL]** — your Mac, or read-only pages of the TiDB console. Production data is neither read nor changed.
* **[PRODUCTION READ — APPROVAL A]** — reads production (dump, fingerprint, status checks). Changes nothing, but uses the RU quota.
  One go-ahead from you covers 4.3, 4.4 and 4.6, and only if the budget in 4.1 allows it.
* **[PRODUCTION WRITE — APPROVAL B]** — the migration (4.8). Only after the developer has reviewed the results from 4.7 and you
  have approved explicitly.
* **[RECOVERY — APPROVAL C]** — only if 4.8 fails (4.9). Nothing in it runs automatically; every write needs its own approval.
* **Not part of this procedure** (each would need its own explicit approval): changing firewall rules, the spending limit or any
  password; restoring a TiDB backup into a new instance; restoring the dump into production; the merge; the deployment.

**Credentials and the terminal (macOS zsh):**
* Run each command on its own. Do not paste lines with `#` comments: interactive zsh treats `#` as a normal word unless
  `setopt interactivecomments` is on.
* `-p` with nothing after it makes mysql/mysqldump **ask** for the password. Never write it on the command line (other programs
  can see command lines), never use the `MYSQL_PWD` variable, and never save it in an option file.
* `read -rs "DATABASE_URL?…"` hides what you paste; the value lives only in that terminal window's memory, not in shell history
  or a file. `unset DATABASE_URL` removes it. After pasting a password or URL, clear the clipboard: `pbcopy < /dev/null`.
* Use a normal macOS Terminal window and close it at the end. Placeholders in `<angle brackets>` are replaced with your values,
  without the brackets. Send the developer error **text** only, never a command with real values.

### Gate 1 — database (backup, restore test, fingerprint, pre-checks, migration)
Do it at a quiet time (nobody entering data), and preferably **in the first days of a month**, when the RU quota is fresh.

#### 4.0 Local preparation [LOCAL]
1. Go to the project folder:
   ```bash
   cd ~/Desktop/Leeds-Global-Manpower
   ```
2. Check that you are on the reviewed code: `development`, at or after the commit the developer names.
   ```bash
   git branch --show-current
   ```
   ```bash
   git log -1 --oneline
   ```
3. Check the MySQL client. This Mac has **two**: the one found first on the PATH is MySQL **26.7** (`/usr/local/mysql`), which
   is not the version these steps were checked with. Use the Homebrew **8.4** client by its full path everywhere below. Expect
   `Ver 8.4.…` for both:
   ```bash
   /opt/homebrew/opt/mysql@8.4/bin/mysqldump --version
   ```
   ```bash
   /opt/homebrew/opt/mysql@8.4/bin/mysql --version
   ```
4. Check that the macOS root certificate store exists:
   ```bash
   ls -l /etc/ssl/cert.pem
   ```

**Stop if:** the branch or commit is not the reviewed one, either client is not 8.4, or `/etc/ssl/cert.pem` is missing.

#### 4.1 Console checks and the Request Unit budget [LOCAL]
In the TiDB Cloud console, **My TiDB** → the production instance:
1. **Plan:** Starter, spending limit 0.
2. **Data → Backup:** time and status of the latest automatic backup (the provider's own copy; kept 1 day).
3. **Usage this month:** write down **U** = Request Units used, **S** = row storage used (GiB), and today's date.
4. **Public endpoint firewall rules:** your current IP address is allowed.
5. **Connect** dialog (MySQL CLI, macOS): note **host**, **port** (4000), **user** (`<prefix>.<user>`), **database name** and the
   **CA path** shown. Do **not** click *Generate / Reset password*: that changes the production password and breaks the live
   site. The password is the one you hold; it is also inside the Vercel Production `DATABASE_URL`, between the `:` after the
   user name and the `@`, URL-encoded (`%40` is `@`, and so on).

**RU budget (go / no-go).** "Less than 80 % used" is *not* a safe rule on its own: what matters is whether the quota left covers
this procedure **and** the live site until the end of the month. Work it out with the numbers from step 3:
* **E** (whole procedure, worst case) = **9 × S × 1,048,576** RU. It covers the dump (blobs are written as hex, about twice their
  size), the fingerprint snapshot, the snapshot and comparison around the migration, an optional second dump, and a margin for
  read and CPU RUs. Example: S = 0.2 GiB → E ≈ 1.9 million RU.
* **B** (live site per day) = U ÷ days elapsed this month. **P** (rest of the month, doubled for safety) = 2 × B × days left.
* **Go only if U + E + P ≤ 40,000,000** (keeps 10 million RU, 20 % of the quota, in reserve at month end). Otherwise wait for
  the monthly reset.

**Stop if:** the plan is not Starter with limit 0; the latest automatic backup shows an error; the budget says no; your IP is
not allowed (adding a rule needs a separate approval); the Connect dialog shows a CA path other than `/etc/ssl/cert.pem` (then
use that path in every command below and tell the developer).

#### 4.2 Encrypted backup volume on the Mac [LOCAL]
All release files go into an encrypted macOS disk image (AES-256) in your home folder: outside the project (it can never be
committed) and outside Desktop/Documents (iCloud does not sync it). Only the encrypted image ever leaves the Mac.
1. Create it. `hdiutil` asks twice for a new password: use a strong one and keep it in your password manager. The image grows
   only as needed; `20g` is its upper limit.
   ```bash
   hdiutil create -size 20g -type SPARSEBUNDLE -fs APFS -encryption AES-256 -volname LGMRelease ~/lgm-release
   ```
2. Check that it is encrypted (expect `encrypted: YES`):
   ```bash
   hdiutil isencrypted ~/lgm-release.sparsebundle
   ```
3. Open it (asks for the image password; mounts at `/Volumes/LGMRelease`):
   ```bash
   hdiutil attach ~/lgm-release.sparsebundle
   ```
4. Check that it is mounted:
   ```bash
   ls -ld /Volumes/LGMRelease
   ```

**Stop if:** any of these fails, or `isencrypted` does not say `YES`. Never write the dump anywhere else.

#### 4.3 mysqldump backup of production [PRODUCTION READ — APPROVAL A]
1. Dump production into the encrypted volume (one command; it asks for the production password):
   ```bash
   /opt/homebrew/opt/mysql@8.4/bin/mysqldump --host=<host> --port=4000 --user='<prefix>.<user>' -p --ssl-mode=VERIFY_IDENTITY --ssl-ca=/etc/ssl/cert.pem --single-transaction --hex-blob --default-character-set=utf8mb4 --set-gtid-purged=OFF --column-statistics=0 --no-tablespaces <database> > /Volumes/LGMRelease/lgm-prod-dump.sql
   ```
   What each option is for (checked on the 8.4 client with a schema-only dump of the local test database):
   * `--ssl-mode=VERIFY_IDENTITY --ssl-ca=…`: TLS with certificate and host-name check.
   * `--single-transaction`: one consistent snapshot transaction (TiDB's `START TRANSACTION` is a snapshot), no table locks.
     It must finish within TiDB's 30-minute limit.
   * `--hex-blob`: binary columns, including the encrypted contract files in `stored_files`, written byte-exact.
   * `--set-gtid-purged=OFF`: no GTID query (TiDB has no GTIDs).
   * `--column-statistics=0`: **required with the 8.4 client**, whose default is on; it would query a MySQL-only statistics table.
   * `--no-tablespaces`: no tablespace query (needs no extra privilege).
2. The last line must say `-- Dump completed on …`:
   ```bash
   tail -n 1 /Volumes/LGMRelease/lgm-prod-dump.sql
   ```
3. Count the tables. Expect **36** (see "Why 36" below):
   ```bash
   grep -c "^CREATE TABLE" /Volumes/LGMRelease/lgm-prod-dump.sql
   ```
4. Record a checksum:
   ```bash
   shasum -a 256 /Volumes/LGMRelease/lgm-prod-dump.sql > /Volumes/LGMRelease/lgm-prod-dump.sql.sha256
   ```
5. Note the size (**K** = size in KiB; `ls -lk` prints it):
   ```bash
   ls -lk /Volumes/LGMRelease/lgm-prod-dump.sql
   ```
6. **Measure the real cost.** Re-read **Usage this month** in the console (the documentation does not say how fast it updates:
   re-read until two readings ten minutes apart agree). The increase since 4.1 is **A**, the measured cost of one dump.
   Check the budget again with the measured figure: go on only if **U(now) + 4 × A + P ≤ 40,000,000** (three more full reads
   plus an optional second dump, each costing at most one dump).

**Why 36:** production runs the five migrations of `main`, which create 18 + 13 + 2 + 1 + 1 = **35** tables and drop none (counted
from the migration files on `main`, which are unchanged on `development`), plus Prisma's own `_prisma_migrations` = **36**.
After the four new migrations there are **54** (18 more). The count method was checked on the local test database (54).

**Stop if:**
* mysqldump prints any error. Typical ones: TLS or access denied; a `SAVEPOINT` error (TiDB refuses savepoints in some
  pessimistic-transaction settings — not seen yet, do not work around it; tell the developer); "transaction too long" or a
  dropped connection (the 30-minute limit);
* the last line is not `-- Dump completed …`;
* the table count is not 36 (an extra or missing table must be explained first);
* the file is unexpectedly small;
* the measured cost A makes the budget fail.

**Second copy outside TiDB Cloud and outside this Mac (recommended):** after detaching the volume (4.7, step 3), copy the
encrypted image to an external drive. Only encrypted data is copied.
```bash
ditto ~/lgm-release.sparsebundle /Volumes/<external drive>/lgm-release.sparsebundle
```

#### 4.4 Production fingerprint [PRODUCTION READ — APPROVAL A]
The fingerprint tool only runs `SELECT` queries. It outputs the database name and host, the applied migration names, table and
column names, and one row count and SHA-256 hash per table — **no row values** (no client data, no password hashes). It covers
every table except Prisma's `_prisma_migrations` (today: **35 application tables**). It reads every row once, so it costs about
as much as the dump (a little less: no hex).
1. Enter the **production** connection string (the exact Vercel Production `DATABASE_URL`; it must end with `sslaccept=strict`
   or `ssl=true`):
   ```bash
   read -rs "DATABASE_URL?Production DATABASE_URL (hidden): "
   ```
   ```bash
   export DATABASE_URL
   ```
2. Take the snapshot:
   ```bash
   npx tsx scripts/release/db-fingerprint.mts snapshot /Volumes/LGMRelease/prod-snapshot-1.json
   ```
   Expected: `Database: <database> on <TiDB host>`, `Applied migrations: 5 (20261109000000_stored_files)`,
   `Snapshot: 35 tables, … rows`.
3. Remove the URL:
   ```bash
   unset DATABASE_URL
   ```

**Stop if:** the host is not the TiDB host (`127.0.0.1` means the variable was not set and the local database was read); the
applied migrations are not exactly 5; there are not 35 tables; the command fails (send the error text, never the URL).

#### 4.5 Local restore test and fingerprint comparison [LOCAL]
Restores the dump into a **new, separate** local database. Production and the local development database
`leeds_global_manpower` (with the UI-V4 demo records) are not touched.
1. Prove the dump file is unchanged (expect `…: OK`):
   ```bash
   shasum -a 256 -c /Volumes/LGMRelease/lgm-prod-dump.sql.sha256
   ```
2. Create the empty test database. **Stop** if it already exists; do not drop anything, choose another name.
   ```bash
   /opt/homebrew/opt/mysql@8.4/bin/mysql --host=127.0.0.1 --port=3307 --user=<local user> -p --execute="CREATE DATABASE lgm_restore_test CHARACTER SET utf8mb4 COLLATE utf8mb4_bin"
   ```
3. Load the dump:
   ```bash
   /opt/homebrew/opt/mysql@8.4/bin/mysql --host=127.0.0.1 --port=3307 --user=<local user> -p lgm_restore_test < /Volumes/LGMRelease/lgm-prod-dump.sql
   ```
4. Enter the **local** connection string `mysql://<local user>:<local password, URL-encoded>@127.0.0.1:3307/lgm_restore_test`
   (no TLS option):
   ```bash
   read -rs "DATABASE_URL?Local restore-test DATABASE_URL (hidden): "
   ```
   ```bash
   export DATABASE_URL
   ```
5. Compare the restored copy with the production snapshot:
   ```bash
   npx tsx scripts/release/db-fingerprint.mts compare /Volumes/LGMRelease/prod-snapshot-1.json
   ```
   Expected: `WARNING: this is not the database the snapshot was taken on` (correct: it is the copy), then
   `RESULT: all 35 tables identical (rows and existing values).`
6. Clear the URL:
   ```bash
   unset DATABASE_URL
   ```

**Stop if:** the checksum is not OK; the load prints any error; any line says `TABLE MISSING` or `COLUMNS MISSING`; a row count
differs. If only tables with JSON columns are `CHANGED` with equal row counts, TiDB and MySQL may format JSON differently — do not
continue either way; send the output to the developer.

#### 4.6 Production pre-checks [PRODUCTION READ — APPROVAL A]
1. Enter the production URL (as in 4.4, step 1):
   ```bash
   read -rs "DATABASE_URL?Production DATABASE_URL (hidden): "
   ```
   ```bash
   export DATABASE_URL
   ```
2. Migration state (prints host and database, never the password):
   ```bash
   npx prisma migrate status
   ```
   Expected: the production database on the TiDB host; **5 migrations applied**; **these 4 not yet applied:**
   `20261210000000_crm_erp_shared_backend`, `20261211000000_legacy_imports`, `20261212000000_manual_archive_cancel`,
   `20261213000000_v4_modules_additive`.
3. Baseline schema check (reads schema information only). Production should match the schema of `main` exactly. This also shows,
   before anything is written, whether Prisma's comparison reports TiDB-specific differences — it has not yet been tried on TiDB:
   ```bash
   git show origin/main:prisma/schema.prisma > /Volumes/LGMRelease/main-schema.prisma
   ```
   ```bash
   npx prisma migrate diff --from-config-datasource --to-schema /Volumes/LGMRelease/main-schema.prisma --exit-code
   ```
   Expected: `No difference detected.` Any difference: send it to the developer; it must be explained before 4.8 (the same
   differences would otherwise make 4.8 step 7 fail).
4. Clear the URL:
   ```bash
   unset DATABASE_URL
   ```
5. User roles (names and counts only). Every role must be `md`, `nitija` or `staff`:
   ```bash
   /opt/homebrew/opt/mysql@8.4/bin/mysql --host=<host> --port=4000 --user='<prefix>.<user>' -p --ssl-mode=VERIFY_IDENTITY --ssl-ca=/etc/ssl/cert.pem --execute="SELECT role, COUNT(*) FROM users GROUP BY role" <database>
   ```

**Stop if:** the host is not the TiDB host; the migration count or names differ; it reports a failed migration, drift, or "not
managed by Prisma Migrate"; it fails with a TLS or "insecure transport" error (send the text, not the URL); any other role appears.

#### 4.7 Review before the migration [LOCAL]
1. Send the developer: the `tail` line, table count, size K and measured cost A from 4.3; the output of 4.4 and of 4.5 step 5;
   the `migrate status` text, the baseline schema check and the roles output from 4.6. None of these contain a password or client data.
2. The developer confirms the results or names what is wrong. **APPROVAL B is given only after that.**
3. Close the encrypted volume while waiting:
   ```bash
   hdiutil detach /Volumes/LGMRelease
   ```

#### 4.8 Migration [PRODUCTION WRITE — APPROVAL B]
At a quiet time, ideally right after 4.3–4.6. If data was entered since the dump, take a fresh dump first: repeat 4.3 with the
file name `lgm-prod-dump-2.sql` and check it the same way.
1. Reopen the encrypted volume and go to the project folder:
   ```bash
   hdiutil attach ~/lgm-release.sparsebundle
   ```
   ```bash
   cd ~/Desktop/Leeds-Global-Manpower
   ```
2. Enter the production URL:
   ```bash
   read -rs "DATABASE_URL?Production DATABASE_URL (hidden): "
   ```
   ```bash
   export DATABASE_URL
   ```
3. Snapshot right before the migration [read]:
   ```bash
   npx tsx scripts/release/db-fingerprint.mts snapshot /Volumes/LGMRelease/prod-before-migration.json
   ```
4. **The migration [write].** Applies exactly the 4 files listed in `RELEASE_MIGRATIONS.md` (`prisma migrate deploy`). Run it
   **once**:
   ```bash
   npm run db:migrate
   ```

After step 4, two separate questions are checked. They must not be mixed up:

**A — Existing data unchanged** (the release promise: no existing row or value is changed or lost) [read]:
5. Compare with the snapshot of step 3:
   ```bash
   npx tsx scripts/release/db-fingerprint.mts compare /Volumes/LGMRelease/prod-before-migration.json
   ```
   Expected: `RESULT: all 35 tables identical (rows and existing values).` The tool compares **only** the 35 tables and the
   columns that existed at snapshot time. The new tables and new columns are deliberately **not** part of this check: they are
   expected and are checked in B. Any `CHANGED` / `MISSING` line is an existing-data problem (or someone used the app in between).

**B — Expected schema additions present** (the 4 migrations fully applied, nothing more) [read]:
6. Expect `Database schema is up to date!` and 9 migrations:
   ```bash
   npx prisma migrate status
   ```
7. Expect `No difference detected.` (compares the live schema with `prisma/schema.prisma`; reads schema information only):
   ```bash
   npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
   ```
8. Expect **54** (35 + 18 new tables + `_prisma_migrations`):
   ```bash
   /opt/homebrew/opt/mysql@8.4/bin/mysql --host=<host> --port=4000 --user='<prefix>.<user>' -p --ssl-mode=VERIFY_IDENTITY --ssl-ca=/etc/ssl/cert.pem --execute="SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()" <database>
   ```

**Finish:**
9. Clear the URL and close the volume:
   ```bash
   unset DATABASE_URL
   ```
   ```bash
   hdiutil detach /Volumes/LGMRelease
   ```
10. Open the live site (still the old code). Check sign-in, Clients, Orders, Finance and Service fees: they must work as before.

**Stop if:** step 4 prints any error → **do not re-run it; go to 4.9**; step 5 is not identical; step 6 is not up to date; step 7
reports a difference; step 8 is not 54; the live site misbehaves. Any of these: stop and send the output to the developer.

#### 4.9 If the migration fails part-way [RECOVERY — APPROVAL C; nothing automatic]
Why it can happen: in MySQL-compatible databases each schema statement (`CREATE TABLE`, `ALTER TABLE`) is committed on its own,
and TiDB's documentation does not say that a multi-statement migration is applied all-or-nothing. A failure can therefore leave
part of one migration applied. Prisma then marks that migration **failed** and refuses further `migrate deploy` runs until it is
resolved. The live site keeps working meanwhile: the old code ignores new tables and columns.

**Never:** re-run `npm run db:migrate`; run `prisma migrate reset` or `db push`; restore the dump into production; or delete
anything without the steps below and the owner's approval of each write.

1. **Keep the evidence [LOCAL]:** save the full terminal output (Terminal → Shell → Export Text As…) into `/Volumes/LGMRelease`.
2. **Diagnose [PRODUCTION READ]:** with the production URL still entered:
   ```bash
   npx prisma migrate status
   ```
   ```bash
   npx tsx scripts/release/db-fingerprint.mts compare /Volumes/LGMRelease/prod-before-migration.json
   ```
   ```bash
   npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script > /Volumes/LGMRelease/remaining-schema-changes.sql
   ```
   The last file lists exactly the schema statements still missing (read only; nothing is executed). Then `unset DATABASE_URL`
   and send the developer the status text, the compare result and `remaining-schema-changes.sql` (schema only, no data).
3. **Decide together** (developer proposes, owner approves the exact statements):
   * **Existing data identical (compare says all 35 identical) — normal case.** Either
     * **complete forward:** the developer reviews the missing statements of the failed migration; they are run once, by hand;
       then `npx prisma migrate resolve --applied <failed migration name>`; then `npm run db:migrate` for any later migration;
       then all of 4.8 A and B again; or
     * **back out:** remove only the objects the failed migration created (they hold no existing data), then
       `npx prisma migrate resolve --rolled-back <failed migration name>`, fix the cause and plan a new attempt.
   * **Existing data changed or missing.** Stop all work. Do not write anything. A restore is decided only with the developer:
     the safe route is restoring the dump into a **new** database or instance and checking it with the fingerprint first; switching
     the live site to it would be a Vercel environment change (separate approval).

### Gate 2 — merge `development` into `main`
Preconditions: gate 1 done (`migrate status` up to date on production); section 1 "open before the merge" resolved; final diff reviewed.
* `main` (`a8a7b18`) is an ancestor of `development`, so the merge is a plain **fast-forward**: no rewrite, no force.
* Done through a GitHub pull request `development` → `main` (reviewable, recorded), or `git push origin <commit>:main`.
* **With the current settings, the merge itself starts the production deployment** (Vercel builds every new `main` commit). So
  approving the merge is approving gate 3; both are asked for together.

### Gate 3 — production deployment and checks
1. Vercel → Deployments: the new Production deployment for the merged commit reaches **Ready** (build ~1–2 min).
2. Sign in (everyone has to, once). Open Dashboard, Clients, Orders, Candidates, Finance, Service fees, Demand letters, Contract
   Library, Settings. Check that no page shows an error, and the Vercel runtime logs show no errors.
3. **Rollback:** Vercel → Deployments → previous production deployment (`a8a7b18`) → *Instant Rollback*. No database rollback
   is needed: the old code was tested on the migrated schema (it ignores the lockout columns). Sessions issued by the new code stay valid in the old code.

## 5. After the release
Update `PROGRESS_REPORT.md` with the production deployment id, the migration time and the fingerprint result. Keep
the fingerprint files (`*.json` in the encrypted volume; no client data) with the release notes. Once the release is confirmed
(suggested: after 30 days without problems), delete the local `lgm_restore_test` database, which holds a plain copy of the real
data, and then the encrypted image `~/lgm-release.sparsebundle` with any external copy. Each deletion is the owner's decision.

## 6. Later phase — Express API, Marketing CRM, Recruitment ERP (not part of this release)
* No new migration is needed for the 2026-12-11 remediation round (G1–G8): schema unchanged (`prisma validate`; local `migrate
  status` up to date; `migrate diff` local DB → schema: no difference). Migration order stays as in section 4.
* Run the API with a process manager and **one** start command (`npm run start` in `server/`), not the development watcher: a
  code change needs a restart (seen locally on 2026-12-11 — the dev API had to be restarted to pick up new code).
* Background work inside the API process: the follow-up reminder job (every `REMINDER_INTERVAL_SECONDS`, default 60; safe with
  several instances — each reminder is claimed once) and the live-update re-check (every 60 s, ends connections of deactivated
  accounts or changed passwords). Both need the process to stay running (no serverless functions).
* File storage: `STORAGE_DRIVER` governs **contract files only** (`db` = table `stored_files` in TiDB, shared with Vercel — counts
  against the 5 GiB Starter row-storage limit); every other upload (visiting cards, CVs, candidate / module documents) is written to
  `UPLOAD_DIR` and needs a persistent, backed-up disk.
* The API needs a long-running Node host with WebSockets (Socket.IO) and a **persistent, backed-up disk** for `UPLOAD_DIR`
  (visiting cards, candidate/CV/module documents live only there; only contract files are in the shared database store).
* The two websites call relative `/api` paths and the refresh cookie is `SameSite=Strict`: serve the websites and the API from the
  same site (one server with a reverse proxy, or subdomains of one custom domain).
* API variables (`server/.env.example`): `NODE_ENV=production`, production `DATABASE_URL`, **the same** `DATA_KEY` and
  `SESSION_SECRET` as Vercel (copied, never generated), `STORAGE_DRIVER=db`, a new API-only `JWT_ACCESS_SECRET` (≥ 32
  characters), `CORS_ORIGINS`, `COOKIE_SECURE=true`, `TRUST_PROXY` behind a proxy, `DEFAULT_WORKSPACE=live`, `IMAP_*` only
  for mailbox sync. With a key or storage mismatch the API refuses to start and says why (values are never printed).
