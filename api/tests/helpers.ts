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
    'TRUNCATE TABLE review_replies, reviews, favourites, book_authors, book_genres, books, authors, genres, sessions, users RESTART IDENTITY CASCADE',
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
