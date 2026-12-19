import type { Role } from '@book-library/shared';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { config } from '../config.js';
import { prisma, type TransactionClient } from '../db.js';
import { nameKey, normaliseName } from '../lib/text.js';

/**
 * Loads the starter library: the starter accounts, genres and the Open Library
 * snapshot committed at `prisma/data/books.json`.
 *
 * It is safe to run on every start, and does two separate things:
 *  - Starter accounts are created if they are missing. This happens on every
 *    run, so an account introduced in a later release (the volunteer) also
 *    appears in a library that was seeded before it existed. An account that
 *    already exists is never touched: its password and role stay as they are.
 *  - Books are loaded only into a library that has none, so edits and
 *    deletions made by users survive redeploys.
 */

// Resolves to api/prisma/data from both src/seed (tsx) and dist/seed (node).
const SNAPSHOT_URL = new URL('../../prisma/data/books.json', import.meta.url);

/** Roughly one seeded book in this many belongs to the demo user. */
const DEMO_OWNERSHIP_INTERVAL = 24;

/**
 * This many of the demo user's books (their most recently added ones) start
 * as PENDING, so the review queue has something in it on a fresh install.
 */
const DEMO_PENDING_BOOKS = 3;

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

/**
 * A variable that is set to an empty string counts as unset: that is how
 * Docker Compose and some hosting dashboards pass "no value".
 */
const blankAsUnset = (value: unknown) => (value === '' ? undefined : value);

const email = (fallback: string) => z.preprocess(blankAsUnset, z.email().default(fallback));

/** No password means "do not create this account". One that is set must be usable. */
const password = (name: string) =>
  z.preprocess(blankAsUnset, z.string().min(8, `${name} must be at least 8 characters`).optional());

const accountsSchema = z.object({
  SEED_ADMIN_EMAIL: email('admin@example.com'),
  SEED_ADMIN_PASSWORD: password('SEED_ADMIN_PASSWORD'),
  SEED_DEMO_EMAIL: email('demo@example.com'),
  SEED_DEMO_PASSWORD: password('SEED_DEMO_PASSWORD'),
  SEED_VOLUNTEER_EMAIL: email('volunteer@example.com'),
  SEED_VOLUNTEER_PASSWORD: password('SEED_VOLUNTEER_PASSWORD'),
});

interface StarterAccount {
  email: string;
  name: string;
  role: Role;
  password: string | undefined;
}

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

/**
 * Returns the id of the account with this email, creating it if it is missing
 * and a password was configured for it; `null` if it is missing and none was.
 *
 * An existing account is returned as it is. Its password is not reset to the
 * configured one and its role is not put back, because either may have been
 * changed on purpose since the first seed.
 */
async function ensureAccount(account: StarterAccount): Promise<string | null> {
  const existing = await prisma.user.findUnique({
    where: { email: account.email },
    select: { id: true },
  });
  if (existing) return existing.id;
  if (!account.password) return null;

  // Hashed only when the account is really being created: hashing is
  // deliberately slow and this runs on every start.
  const passwordHash = await bcrypt.hash(account.password, config.bcryptCost);
  // An upsert, in case another instance starting at the same moment won.
  const created = await prisma.user.upsert({
    where: { email: account.email },
    update: {},
    create: { email: account.email, name: account.name, role: account.role, passwordHash },
    select: { id: true },
  });
  return created.id;
}

export async function seedDatabase(): Promise<SeedResult> {
  // Passwords come from the environment and are never committed. Checked
  // before any write, so a bad value cannot leave a half-seeded database.
  const accounts = accountsSchema.safeParse(process.env);
  if (!accounts.success) {
    const problems = accounts.error.issues.map((issue) => issue.message).join('; ');
    throw new Error(`Cannot seed: ${problems}`);
  }
  const env = accounts.data;

  const existing = await prisma.book.count();
  // The books belong to the admin and the demo user, so a first seed needs
  // both. The volunteer owns nothing and stays optional: deployments set up
  // before that account existed have no password for it and must still start.
  if (existing === 0 && !(env.SEED_ADMIN_PASSWORD && env.SEED_DEMO_PASSWORD)) {
    throw new Error('Cannot seed: SEED_ADMIN_PASSWORD and SEED_DEMO_PASSWORD are required');
  }

  const adminId = await ensureAccount({
    email: env.SEED_ADMIN_EMAIL,
    name: 'Library Admin',
    role: 'ADMIN',
    password: env.SEED_ADMIN_PASSWORD,
  });
  const demoId = await ensureAccount({
    email: env.SEED_DEMO_EMAIL,
    name: 'Demo Reader',
    role: 'USER',
    password: env.SEED_DEMO_PASSWORD,
  });
  await ensureAccount({
    email: env.SEED_VOLUNTEER_EMAIL,
    name: 'Library Volunteer',
    role: 'VOLUNTEER',
    password: env.SEED_VOLUNTEER_PASSWORD,
  });

  if (existing > 0) return { seeded: false, books: existing };
  if (!adminId || !demoId) throw new Error('Cannot seed: the starter accounts are missing');

  const snapshot = snapshotSchema.parse(JSON.parse(await readFile(SNAPSHOT_URL, 'utf8')));

  const isDemoBook = (index: number) => index % DEMO_OWNERSHIP_INTERVAL === 0;
  const pendingIndexes = new Set(
    snapshot.books
      .map((_book, index) => index)
      .filter(isDemoBook)
      .slice(-DEMO_PENDING_BOOKS),
  );

  // Ids are generated here so every table can be filled with one bulk insert
  // each, instead of several hundred round trips to a remote database.
  const genreIds = new Map(snapshot.genres.map((genre) => [genre.slug, randomUUID()]));
  const authors = new Map<string, { id: string; name: string; nameKey: string }>();
  for (const book of snapshot.books) {
    for (const name of book.authors) {
      const key = nameKey(name);
      if (!authors.has(key))
        authors.set(key, { id: randomUUID(), name: normaliseName(name), nameKey: key });
    }
  }

  const insertLibrary = async (tx: TransactionClient) => {
    // skipDuplicates: the genres and authors may already exist if every book
    // was deleted and the seed is running again.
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
      const createdAt = new Date(newest - (snapshot.books.length - index) * 60_000);
      // The snapshot is the library's own catalogue, so it is approved as it
      // is loaded, by the admin. The few pending ones await a real decision.
      const review = pendingIndexes.has(index)
        ? { status: 'PENDING' as const, reviewedById: null, reviewedAt: null }
        : { status: 'APPROVED' as const, reviewedById: adminId, reviewedAt: createdAt };
      return {
        id: randomUUID(),
        title: book.title,
        description: book.description,
        coverUrl: coverUrl(book.coverId),
        publishedYear: book.publishedYear,
        authorNames: bookAuthors.map((author) => author.name).join(', '),
        createdById: isDemoBook(index) ? demoId : adminId,
        createdAt,
        review,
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
        ...book.review,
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
