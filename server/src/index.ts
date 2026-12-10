import http from 'node:http';
import { env } from './env';
import { createApp } from './app';
import { prisma } from './db';
import { initSockets, closeSockets } from './services/sockets';
import { startReminders, stopReminders } from './services/reminders';
import { checkSharedConfig } from './services/configCheck';

// Encryption key + contract storage must match the Next.js app (same database); production refuses to start otherwise.
if (!(await checkSharedConfig())) { console.error('Refusing to start: fix the configuration above.'); await prisma.$disconnect(); process.exit(1); }
const server = http.createServer(createApp());
initSockets(server);
server.listen(env.API_PORT, () => {
  console.log(`Leads Global API listening on http://localhost:${env.API_PORT} (workspace default: ${env.DEFAULT_WORKSPACE})`);
  startReminders();
});
async function shutdown() {
  stopReminders();
  await closeSockets();
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
