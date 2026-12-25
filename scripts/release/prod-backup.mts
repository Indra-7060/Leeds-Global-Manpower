/**
 * Full logical backup of the PRODUCTION database, taken by the production build right before an approved migration
 * (scripts/release/production-migrate.mts). Every table is exported row by row (exact values: dates as stored, big numbers
 * as text, binary as base64) to one gzip JSON file per table in the project's PRIVATE Vercel Blob store (the same private
 * store as the uploaded files), next to a manifest with each table's row count and SHA-256. Each file is read back and
 * its hash checked; any failure stops the build before the migration, so nothing in the database changes.
 * Nothing secret is printed: only table names, row counts and the backup folder name.
 */
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import mariadb from 'mariadb';
import { poolConfig } from '../../src/lib/db-config';

type Blob = typeof import('@vercel/blob');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const encode = (_k: string, v: unknown) => {
  if (typeof v === 'bigint') return { $bigint: v.toString() };
  if (v && typeof v === 'object' && (v as { type?: string }).type === 'Buffer' && Array.isArray((v as { data?: unknown }).data)) return { $base64: Buffer.from((v as { data: number[] }).data).toString('base64') };
  return v;
};

/** Where the files go: the private Vercel Blob store (a test passes an in-memory store). */
export type BackupStore = { put: (pathname: string, body: Buffer, type: string) => Promise<void>; read: (pathname: string) => Promise<Buffer> };
async function blobStore(): Promise<BackupStore> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error('no private Blob store configured for the backup');
  const blob: Blob = await import('@vercel/blob');
  return { put: async (p, body, type) => { await blob.put(p, body, { access: 'private', addRandomSuffix: false, contentType: type }); }, read: (p) => readBack(blob, p) };
}

async function readBack(blob: Blob, pathname: string) {
  const r = await blob.get(pathname, { access: 'private', useCache: false });
  if (!r?.stream) throw new Error(`backup file ${pathname} could not be read back`);
  const chunks: Buffer[] = [];
  for await (const c of r.stream as unknown as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

export async function backupProduction(label: string, given?: BackupStore) {
  const store = given ?? await blobStore();
  const folder = `backups/production/${new Date().toISOString().replace(/[:.]/g, '-')}-${label}`;
  const c = await mariadb.createConnection({ ...poolConfig(1), dateStrings: true, bigIntAsNumber: false, decimalAsNumber: false });
  const manifest: { createdAt: string; label: string; database: string; tables: { table: string; rows: number; bytes: number; sha256: string }[] } = { createdAt: new Date().toISOString(), label, database: '', tables: [] };
  try {
    manifest.database = (await c.query('SELECT DATABASE() d'))[0].d;
    const tables: string[] = (await c.query("SELECT table_name t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name")).map((r: { t: string }) => r.t);
    for (const t of tables) {
      const rows = await c.query(`SELECT * FROM \`${t.replace(/`/g, '')}\``);
      const body = gzipSync(Buffer.from(JSON.stringify({ table: t, rows: [...rows] }, encode)));
      const pathname = `${folder}/${t}.json.gz`;
      await store.put(pathname, body, 'application/gzip');
      if (sha(await store.read(pathname)) !== sha(body)) throw new Error(`backup of table ${t} did not verify`);
      manifest.tables.push({ table: t, rows: rows.length, bytes: body.length, sha256: sha(body) });
    }
  } finally { await c.end(); }
  const m = Buffer.from(JSON.stringify(manifest, null, 2));
  await store.put(`${folder}/manifest.json`, m, 'application/json');
  if (sha(await store.read(`${folder}/manifest.json`)) !== sha(m)) throw new Error('backup manifest did not verify');
  const total = manifest.tables.reduce((s, x) => s + x.rows, 0);
  console.log(`prod-backup: ${manifest.tables.length} tables, ${total} rows saved and verified in private Blob folder ${folder}`);
  console.log(`prod-backup: ${manifest.tables.filter((x) => x.rows).map((x) => `${x.table}=${x.rows}`).join(' ')}`);
  return folder;
}
