import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient, Prisma } from '../../src/generated/prisma/client';
import { poolConfig } from '../../src/lib/db-config';

// Same generated client, adapter and connection settings as the Next.js app (one schema, one database).
export const prisma = new PrismaClient({ adapter: new PrismaMariaDb(poolConfig(Number(process.env.DB_POOL) || 10)) });
export { Prisma };
export type Tx = Prisma.TransactionClient;

// Money/decimal columns are sent to the browser as plain numbers.
(Prisma.Decimal.prototype as any).toJSON = function () { return Number(this.toString()); };
