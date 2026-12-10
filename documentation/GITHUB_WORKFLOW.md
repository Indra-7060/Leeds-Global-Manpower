# GitHub workflow

Repository: `https://github.com/Indra-7060/Leeds-Global-Manpower` (existing — no new repository is created).

## Branches
| Branch | Purpose | Rule |
|---|---|---|
| `main` | production (the live Vercel website builds from it) | never commit directly, never force-push, change only by an approved merge |
| `development` | all CRM / ERP / API work | local commits; pushed only with the owner's explicit approval |

Current state: `development` exists **only locally**. GitHub has only `main`. Nothing from this work has been pushed.

## Day-to-day
```bash
git switch development        # never work on main
git status                    # check that no .env, uploads or private files are staged
git add <files>               # add files by name, not "git add -A"
git commit                    # message explains what changed and why
```
`.gitignore` excludes `.env*` (except `.env.example`), `server/.env`, `server/uploads/`, `storage/`, `apps/*/dist/`, `node_modules/`.

## Before the first push of `development` (owner's checklist)
1. Owner has reviewed the Vercel settings of **both** projects that build this repository (see `VERCEL_DEPLOYMENT_GUIDE.md`):
   * Production Branch is `main` in both.
   * Preview deployments of `development` are either disabled or use a **separate preview database** — never the production `DATABASE_URL`.
2. All tests pass (`TESTING_REPORT.md`).
3. `git log origin/main..development` shows only the intended commits; `git diff origin/main..development --stat` contains no secrets.
4. Owner gives explicit approval, then: `git push -u origin development` (a normal push of a new branch — no force).

## Getting the work into production (later, with approval)
1. Open a pull request `development → main` on GitHub; review the diff.
2. Back up the production database; apply the additive migrations (`MIGRATION_REPORT.md`).
3. Merge the pull request (no squash of others' commits, no force-push). Vercel then deploys `main` to production.
4. Check the live site; if anything is wrong, use Vercel's "Instant Rollback" to the previous production deployment (the additive migrations do not need to be rolled back).

## Authentication
If GitHub asks for credentials, the owner signs in (GitHub CLI / credential manager). Passwords and tokens are never typed into or stored by the assistant.
