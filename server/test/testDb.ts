import fs from 'node:fs';
import path from 'node:path';

/** Test database URL: TEST_DATABASE_URL, or the root .env DATABASE_URL with the database name + "_test". Refuses anything not ending in _test. */
export function testDbUrl(): string {
  let url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const envFile = path.resolve(import.meta.dirname, '../../.env');
    const line = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8').split('\n').find((l) => l.startsWith('DATABASE_URL=')) : undefined;
    if (!line) throw new Error('Set TEST_DATABASE_URL (a dedicated *_test database) to run the API tests.');
    const u = new URL(line.slice('DATABASE_URL='.length).replace(/^"|"$/g, ''));
    u.pathname = u.pathname.replace(/\/?$/, '') + '_test';
    url = u.toString();
  }
  if (!new URL(url).pathname.endsWith('_test')) throw new Error('Refusing to run tests: the test database name must end with "_test".');
  return url;
}
