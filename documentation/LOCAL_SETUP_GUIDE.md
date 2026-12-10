# Local setup guide (macOS)

## Requirements
Node.js 22 or newer (tested with 24.13.1), npm, MySQL 8.4 (or XAMPP MariaDB), Git.

## 1. Database
Create two empty databases (names are examples): `leeds_global_manpower` (development) and `leeds_global_manpower_test` (tests — **must end in `_test`**).

## 2. Settings (never commit these files)
```bash
cp .env.example .env              # DATABASE_URL, SESSION_SECRET (Next.js app + API database)
cp server/.env.example server/.env  # JWT_ACCESS_SECRET (≥32 chars), COOKIE_SECURE=false for http://localhost
```
Generate secrets with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.

## 3. Install and prepare
```bash
npm install                      # root (Next.js) — runs prisma generate
npm run db:migrate               # applies all migrations to DATABASE_URL
npm run db:seed                  # first time only: md / nitija / staff + DEMO data (needs SEED_PASSWORD)
cd server && npm install && npm run seed:crm && cd ..   # ten executive slots
cd apps && npm install && cd ..  # CRM + ERP websites and @lgm/shared
```

## 4. Run (four terminals)
```bash
npm run dev                          # Next.js app  http://localhost:3000
cd server && npm run dev             # API          http://localhost:4000  (/api/health)
cd apps/crm && npm run dev           # Marketing CRM http://localhost:5173
cd apps/erp && npm run dev           # Recruitment ERP http://localhost:5174
```
The two websites proxy `/api` and `/socket.io` to port 4000.

## 5. Tests
```bash
npm test                 # root unit tests
npm run lint && npm run typecheck
cd server && npm test    # API tests – uses the *_test database only
cd server && npm run typecheck
cd apps/crm && npm run build; cd ../erp && npm run build
```
`npm run test:db` / `npm run test:v8` are the Next.js app's database integration checks: they use the database in `.env`, DEMO workspace only, and clean up after themselves. Never point `.env` at production when running them.

## Troubleshooting
* `JWT_ACCESS_SECRET … must be at least 32 characters` → fill `server/.env`.
* Login works but the refresh fails on http → `COOKIE_SECURE=false` in `server/.env` (local only).
* `Table … legacy_imports doesn't exist` → run `npm run db:migrate`.
