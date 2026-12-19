import type { BookInput, Role } from '@book-library/shared';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db.js';

export const app = createApp();
export const PASSWORD = 'correct-horse-battery';

/** Empties every table. Called before each test so tests cannot affect each other. */
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE genre_preferences, collection_books, collections, review_replies, reviews, shelf_entries, favourites, book_authors, book_genres, books, authors, genres, sessions, users RESTART IDENTITY CASCADE',
  );
}

export async function createUser(email: string, role: Role = 'USER') {
  return prisma.user.create({
    data: { email, name: email.split('@')[0]!, role, passwordHash: await bcrypt.hash(PASSWORD, 4) },
  });
}

/** Returns an agent that keeps cookies between requests, signed in as `email`. */
export async function signedInAgent(email: string, role: Role = 'USER') {
  const user = await createUser(email, role);
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { agent, user };
}

/**
 * Marks every book as approved, directly in the database. A book added by an
 * ordinary user starts as pending and is hidden from everyone else, so tests
 * about something other than the approval workflow call this once their
 * fixtures exist. The workflow itself is tested through the API in
 * `moderation.test.ts`.
 */
export async function approveAllBooks(): Promise<void> {
  await prisma.book.updateMany({ data: { status: 'APPROVED' } });
}

export async function createGenres(...names: string[]) {
  return Promise.all(
    names.map((name) =>
      prisma.genre.create({ data: { name, slug: name.toLowerCase().replace(/\s+/g, '-') } }),
    ),
  );
}

export function bookInput(overrides: Partial<BookInput> & Pick<BookInput, 'genreIds'>): BookInput {
  return {
    title: 'A Wizard of Earthsea',
    description: 'A young mage learns the cost of power.',
    publishedYear: 1968,
    authors: ['Ursula K. Le Guin'],
    ...overrides,
  };
}

/** Number of rows in every table, for asserting that an operation left the rest alone. */
export async function rowCounts() {
  const [
    users,
    sessions,
    books,
    authors,
    genres,
    bookAuthors,
    bookGenres,
    favourites,
    reviews,
    reviewReplies,
    shelfEntries,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.session.count(),
    prisma.book.count(),
    prisma.author.count(),
    prisma.genre.count(),
    prisma.bookAuthor.count(),
    prisma.bookGenre.count(),
    prisma.favourite.count(),
    prisma.review.count(),
    prisma.reviewReply.count(),
    prisma.shelfEntry.count(),
  ]);
  return {
    users,
    sessions,
    books,
    authors,
    genres,
    bookAuthors,
    bookGenres,
    favourites,
    reviews,
    reviewReplies,
    shelfEntries,
  };
}
