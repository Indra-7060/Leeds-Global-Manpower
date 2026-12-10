import { execSync } from 'node:child_process';
import path from 'node:path';
import { testDbUrl } from './testDb';

/** Brings the dedicated *_test database up to date with the repository migrations (never touches the dev/production database). */
export default function setup() {
  execSync('npx prisma migrate deploy', { cwd: path.resolve(import.meta.dirname, '../..'), env: { ...process.env, DATABASE_URL: testDbUrl() }, stdio: 'pipe' });
}
