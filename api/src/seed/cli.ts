/** `npm run db:seed -w api` — adds missing starter accounts, and the starter library if there are no books. */
import { prisma } from '../db.js';
import { seedDatabase } from './seed.js';

try {
  const result = await seedDatabase();
  console.log(
    result.seeded
      ? `Seeded ${result.books} books.`
      : `Skipped: the database already has ${result.books} books.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
