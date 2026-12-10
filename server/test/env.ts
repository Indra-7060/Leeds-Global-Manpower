import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { testDbUrl } from './testDb';

Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: testDbUrl(), JWT_ACCESS_SECRET: crypto.randomBytes(40).toString('hex'), COOKIE_SECURE: 'false', DEFAULT_WORKSPACE: 'demo',
  CORS_ORIGINS: 'http://localhost:5173,http://localhost:5174', UPLOAD_DIR: path.join(os.tmpdir(), 'lgm-api-test-uploads'), IMAP_HOST: '', IMAP_USER: '', IMAP_PASSWORD: '',
});
