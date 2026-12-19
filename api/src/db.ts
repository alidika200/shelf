import { PrismaPg } from '@prisma/adapter-pg';
import { config } from './config.js';
import { PrismaClient } from './generated/prisma/client.js';

export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: config.databaseUrl }),
});

/** The client type inside `prisma.$transaction(async (tx) => ...)`. */
export type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
