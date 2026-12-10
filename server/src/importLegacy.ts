/**
 * Legacy browser-app import (Marketing CRM V2 / Recruitment ERP V4 JSON backups).
 *
 *   npm run import:legacy -- --crm crm_backup.json [--cards visiting_cards.json] --erp erp_backup.json \
 *        --as <username> [--workspace demo|live] [--include-sample] [--apply]
 *
 * Without --apply nothing is written: the import runs inside a transaction that is rolled back and only the report is printed.
 * The default workspace is "demo", so a first real run lands in the demo data and can be checked before importing to live.
 */
import { readFileSync } from 'node:fs';
import { prisma } from './db';
import { importLegacy } from './services/legacyImport';

function arg(name: string) { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; }
const flag = (name: string) => process.argv.includes(`--${name}`);
const load = (p?: string) => (p ? JSON.parse(readFileSync(p, 'utf8')) : null);

async function main() {
  const crm = load(arg('crm')); const erp = load(arg('erp')); const cards = load(arg('cards'));
  if (!crm && !erp) throw new Error('Give --crm <file> and/or --erp <file>');
  const workspace = (arg('workspace') ?? 'demo') as 'demo' | 'live';
  if (!['demo', 'live'].includes(workspace)) throw new Error('--workspace must be demo or live');
  const username = arg('as');
  if (!username) throw new Error('Give --as <username> (an active admin who will be recorded as the importer)');
  const user = await prisma.user.findUnique({ where: { username } });
  if (!user || !user.active || !['md', 'nitija', 'mkt_admin', 'rec_admin'].includes(user.role)) throw new Error(`--as ${username}: not an active admin account`);
  const apply = flag('apply');
  const report = await importLegacy({ crm, erp, cards }, { workspace, userId: user.id, includeSample: flag('include-sample'), apply });
  console.log(`\nLegacy import — ${apply ? 'APPLIED' : 'DRY RUN (nothing written; add --apply to import)'} — workspace ${workspace}\n`);
  console.table(Object.fromEntries(Object.entries(report.counts).map(([k, v]) => [k, v])));
  if (Object.keys(report.notImported).length) { console.log('\nNot imported (by design):'); for (const [k, v] of Object.entries(report.notImported)) if (v) console.log(`  ${k}: ${v}`); }
  if (report.warnings.length) { console.log(`\nWarnings (${report.warnings.length}):`); for (const w of report.warnings) console.log(`  • ${w}`); }
}
main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e instanceof Error ? e.message : e); await prisma.$disconnect(); process.exit(1); });
