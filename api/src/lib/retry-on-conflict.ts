import { Prisma } from '../generated/prisma/client.js';

/**
 * Runs an upsert, and runs it once more if another request inserted the same
 * row in between.
 *
 * Prisma performs an upsert as a lookup followed by an insert, so when two
 * requests create the same row at once (a double click is enough) the slower
 * insert hits the unique index. By then the row exists, and the second run
 * takes the update path. Not for use inside a transaction: PostgreSQL refuses
 * further statements there once one has failed.
 */
export async function retryOnConflict<T>(upsert: () => Promise<T>): Promise<T> {
  try {
    return await upsert();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return upsert();
    }
    throw error;
  }
}
