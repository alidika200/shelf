import type { Book } from '@book-library/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { app, bookInput, createGenres, resetDatabase, signedInAgent } from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

async function library() {
  const [fantasy] = await createGenres('Fantasy');
  const admin = await signedInAgent('admin@example.com', 'ADMIN');
  const reader = await signedInAgent('reader@example.com');
  const add = async (agent: typeof admin.agent, title: string) =>
    (
      await agent
        .post('/api/books')
        .send(bookInput({ title, genreIds: [fantasy!.id] }))
        .expect(201)
    ).body as Book;
  for (const title of ['The Hobbit', 'Frankenstein; or, The Modern Prometheus', 'Dune']) {
    await add(admin.agent, title);
  }
  return { admin, reader, add };
}

const similar = async (
  agent: Awaited<ReturnType<typeof library>>['reader']['agent'],
  title: string,
) =>
  (await agent.get('/api/books/similar').query({ title }).expect(200)).body.items.map(
    (book: Book) => book.title,
  );

describe('GET /api/books/similar', () => {
  it('finds a book despite different case, a missing article, a typo or a left-out subtitle', async () => {
    const { reader } = await library();

    expect(await similar(reader.agent, 'the HOBBIT')).toEqual(['The Hobbit']);
    expect(await similar(reader.agent, 'Hobbit')).toEqual(['The Hobbit']);
    expect(await similar(reader.agent, 'The Hobbitt')).toEqual(['The Hobbit']);
    expect(await similar(reader.agent, 'Frankenstein')).toEqual([
      'Frankenstein; or, The Modern Prometheus',
    ]);
  });

  it('finds nothing for an unrelated title or a word many titles share', async () => {
    const { reader } = await library();

    expect(await similar(reader.agent, 'Gardening for Beginners')).toEqual([]);
    expect(await similar(reader.agent, 'The')).toEqual([]);
  });

  it('puts the closest title first and can leave one book out', async () => {
    const { admin, reader, add } = await library();
    const sequel = await add(admin.agent, 'Dune Messiah');

    expect(await similar(reader.agent, 'Dune')).toEqual(['Dune', 'Dune Messiah']);
    const without = await reader.agent
      .get('/api/books/similar')
      .query({ title: 'Dune', excludeId: sequel.id });
    expect(without.body.items.map((book: Book) => book.title)).toEqual(['Dune']);
  });

  it('never reveals someone else’s pending suggestion, but shows it to moderators', async () => {
    const { admin, reader, add } = await library();
    const other = await signedInAgent('other@example.com');
    await add(other.agent, 'Piranesi');

    expect(await similar(reader.agent, 'Piranesi')).toEqual([]);
    expect(await similar(other.agent, 'Piranesi')).toEqual(['Piranesi']);
    expect(await similar(admin.agent, 'Piranesi')).toEqual(['Piranesi']);
  });

  it('only advises: a book with an existing title can still be suggested', async () => {
    const { reader, add } = await library();

    expect((await add(reader.agent, 'The Hobbit')).status).toBe('PENDING');
  });

  it('requires a session and a usable title', async () => {
    const { reader } = await library();

    await request(app).get('/api/books/similar').query({ title: 'Dune' }).expect(401);
    const missing = await reader.agent.get('/api/books/similar');
    expect(missing.status).toBe(400);
    expect(missing.body.error.details[0].path).toBe('title');
  });
});
