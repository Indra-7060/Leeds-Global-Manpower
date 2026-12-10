/**
 * Creates the ten marketing-executive slots from Marketing CRM V2 (exec1–exec10) if they do not exist yet.
 *  • exec1–exec5: active accounts "Marketing Executive 1–5" (the CRM V2 names; real names/contacts are entered by an admin).
 *  • exec6–exec10: PLACEHOLDER slots — inactive, cannot sign in, no invented details.
 * Never changes or deletes existing users. Passwords are random (or SEED_EXEC_PASSWORD) and must be changed at first sign-in.
 *   npm run seed:crm            (in server/)
 */
import crypto from 'node:crypto';
import { prisma } from './db';
import { hashPassword } from './services/passwords';

async function main() {
  const shared = process.env.SEED_EXEC_PASSWORD;
  const created: string[] = [];
  for (let i = 1; i <= 10; i++) {
    const username = `exec${i}`;
    if (await prisma.user.findFirst({ where: { OR: [{ username }, { executiveNo: i }] } })) continue;
    const placeholder = i > 5;
    const password = shared || `${crypto.randomBytes(9).toString('base64url')}A1`;
    await prisma.user.create({ data: {
      username, email: `${username}@lgm.local`, name: `Marketing Executive ${i}`, role: 'mkt_exec', executiveNo: i, placeholder, active: !placeholder,
      notes: placeholder ? 'Placeholder – details will be shared by the client' : null, passwordHash: await hashPassword(password, 'mkt_exec'), mustChangePassword: true,
    } });
    created.push(placeholder ? `${username} (placeholder, inactive)` : `${username}${shared ? '' : '  password: ' + password}`);
  }
  console.log(created.length ? `Created:\n  ${created.join('\n  ')}\n(Shown once. Executives must change the password at first sign-in.)` : 'All ten executive slots already exist – nothing changed.');
  const mktAdmins = await prisma.user.count({ where: { role: { in: ['mkt_admin', 'md', 'nitija'] }, active: true } });
  if (!mktAdmins) console.log('Note: no active CRM administrator (md / nitija / mkt_admin) exists. Run the existing `npm run db:seed` first.');
}
main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
