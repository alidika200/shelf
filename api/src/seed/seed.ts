import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { config } from '../config.js';
import { prisma, type TransactionClient } from '../db.js';
import { nameKey } from '../lib/text.js';

/**
 * Loads the starter library: genres, two accounts and the Open Library
 * snapshot committed at `prisma/data/books.json`.
 *
 * It is safe to run on every start. If the database already holds any book it
 * does nothing, so edits and deletions made by users survive redeploys.
 */

// Resolves to api/prisma/data from both src/seed (tsx) and dist/seed (node).
const SNAPSHOT_URL = new URL('../../prisma/data/books.json', import.meta.url);

/** Roughly one seeded book in this many belongs to the demo user. */
const DEMO_OWNERSHIP_INTERVAL = 24;

const snapshotSchema = z.object({
  genres: z.array(z.object({ name: z.string(), slug: z.string() })),
  books: z.array(
    z.object({
      title: z.string(),
      authors: z.array(z.string()).min(1),
      publishedYear: z.number().int().nullable(),
      coverId: z.number().int(),
      description: z.string().nullable(),
      genres: z.array(z.string()).min(1),
    }),
  ),
});

const accountsSchema = z.object({
  SEED_ADMIN_EMAIL: z.email().default('admin@example.com'),
  SEED_ADMIN_PASSWORD: z.string().min(8, 'SEED_ADMIN_PASSWORD must be at least 8 characters'),
  SEED_DEMO_EMAIL: z.email().default('demo@example.com'),
  SEED_DEMO_PASSWORD: z.string().min(8, 'SEED_DEMO_PASSWORD must be at least 8 characters'),
});

export interface SeedResult {
  seeded: boolean;
  books: number;
}

/**
 * `?default=false` makes Open Library answer 404 for a missing cover instead
 * of a blank 1x1 image, so the browser's `onerror` fallback can take over.
 */
function coverUrl(coverId: number): string {
  return `https://covers.openlibrary.org/b/id/${coverId}-L.jpg?default=false`;
}

export async function seedDatabase(): Promise<SeedResult> {
  const existing = await prisma.book.count();
  if (existing > 0) return { seeded: false, books: existing };

  // Passwords come from the environment and are never committed. Checked
  // before any write, so a missing value cannot leave a half-seeded database.
  const accounts = accountsSchema.safeParse(process.env);
  if (!accounts.success) {
    const problems = accounts.error.issues.map((issue) => issue.message).join('; ');
    throw new Error(`Cannot seed: ${problems}`);
  }
  const env = accounts.data;

  const snapshot = snapshotSchema.parse(JSON.parse(await readFile(SNAPSHOT_URL, 'utf8')));

  const [adminHash, demoHash] = await Promise.all([
    bcrypt.hash(env.SEED_ADMIN_PASSWORD, config.bcryptCost),
    bcrypt.hash(env.SEED_DEMO_PASSWORD, config.bcryptCost),
  ]);

  // Ids are generated here so every table can be filled with one bulk insert
  // each, instead of several hundred round trips to a remote database.
  const genreIds = new Map(snapshot.genres.map((genre) => [genre.slug, randomUUID()]));
  const authors = new Map<string, { id: string; name: string; nameKey: string }>();
  for (const book of snapshot.books) {
    for (const name of book.authors) {
      const key = nameKey(name);
      if (!authors.has(key)) authors.set(key, { id: randomUUID(), name, nameKey: key });
    }
  }

  const insertLibrary = async (tx: TransactionClient) => {
    // Upserts: the accounts and genres may already exist if every book was
    // deleted and the seed is running again.
    const admin = await tx.user.upsert({
      where: { email: env.SEED_ADMIN_EMAIL },
      update: {},
      create: {
        email: env.SEED_ADMIN_EMAIL,
        name: 'Library Admin',
        role: 'ADMIN',
        passwordHash: adminHash,
      },
    });
    const demo = await tx.user.upsert({
      where: { email: env.SEED_DEMO_EMAIL },
      update: {},
      create: {
        email: env.SEED_DEMO_EMAIL,
        name: 'Demo Reader',
        role: 'USER',
        passwordHash: demoHash,
      },
    });

    await tx.genre.createMany({
      data: snapshot.genres.map((genre) => ({ id: genreIds.get(genre.slug)!, ...genre })),
      skipDuplicates: true,
    });
    await tx.author.createMany({ data: [...authors.values()], skipDuplicates: true });

    // Re-read both, because skipDuplicates may have kept rows with other ids.
    const genreBySlug = new Map((await tx.genre.findMany()).map((genre) => [genre.slug, genre.id]));
    const authorByKey = new Map(
      (await tx.author.findMany()).map((author) => [author.nameKey, author]),
    );

    // Spread creation times a minute apart so "newest first" has a real order.
    const newest = Date.now();
    const books = snapshot.books.map((book, index) => {
      const bookAuthors = book.authors.map((name) => authorByKey.get(nameKey(name))!);
      return {
        id: randomUUID(),
        title: book.title,
        description: book.description,
        coverUrl: coverUrl(book.coverId),
        publishedYear: book.publishedYear,
        authorNames: bookAuthors.map((author) => author.name).join(', '),
        createdById: index % DEMO_OWNERSHIP_INTERVAL === 0 ? demo.id : admin.id,
        createdAt: new Date(newest - (snapshot.books.length - index) * 60_000),
        authorIds: bookAuthors.map((author) => author.id),
        genreIds: book.genres.flatMap((slug) => genreBySlug.get(slug) ?? []),
      };
    });

    await tx.book.createMany({
      data: books.map((book) => ({
        id: book.id,
        title: book.title,
        description: book.description,
        coverUrl: book.coverUrl,
        publishedYear: book.publishedYear,
        authorNames: book.authorNames,
        createdById: book.createdById,
        createdAt: book.createdAt,
      })),
    });
    await tx.bookAuthor.createMany({
      data: books.flatMap((book) =>
        [...new Set(book.authorIds)].map((authorId, position) => ({
          bookId: book.id,
          authorId,
          position,
        })),
      ),
    });
    await tx.bookGenre.createMany({
      data: books.flatMap((book) =>
        [...new Set(book.genreIds)].map((genreId) => ({ bookId: book.id, genreId })),
      ),
    });
  };

  // The initial bulk load can exceed Prisma's five-second default on a small
  // instance. Keep it atomic and leave the timeout for ordinary requests alone.
  await prisma.$transaction(insertLibrary, { timeout: 30_000 });
  return { seeded: true, books: snapshot.books.length };
}
