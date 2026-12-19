import type { Book } from '@book-library/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { app, bookInput, createGenres, resetDatabase, signedInAgent } from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

/** Books that share an author, a genre, both or nothing with "Earthsea". */
async function library() {
  const [fantasy, scifi, history] = await createGenres('Fantasy', 'Science Fiction', 'History');
  const admin = await signedInAgent('admin@example.com', 'ADMIN');
  const reader = await signedInAgent('reader@example.com');
  const add = async (title: string, author: string, ...genres: { id: string }[]) =>
    (
      await admin.agent
        .post('/api/books')
        .send(bookInput({ title, authors: [author], genreIds: genres.map((genre) => genre.id) }))
        .expect(201)
    ).body as Book;
  return {
    admin,
    reader,
    fantasy: fantasy!,
    earthsea: await add('Earthsea', 'Ursula K. Le Guin', fantasy!),
    tehanu: await add('Tehanu', 'Ursula K. Le Guin', fantasy!), // 3 + 1
    dispossessed: await add('The Dispossessed', 'Ursula K. Le Guin', scifi!), // 3
    hobbit: await add('The Hobbit', 'J. R. R. Tolkien', fantasy!), // 1
    rome: await add('Rome', 'Mary Beard', history!), // 0
  };
}

const titles = (response: request.Response) => response.body.items.map((book: Book) => book.title);

describe('GET /api/books/:id/related', () => {
  it('ranks a shared author above a shared genre and leaves out unrelated books', async () => {
    const { earthsea } = await library();

    const response = await request(app).get(`/api/books/${earthsea.id}/related`).expect(200);

    expect(titles(response)).toEqual(['Tehanu', 'The Dispossessed', 'The Hobbit']);
  });

  it('puts the better rated of two equal matches first', async () => {
    const { admin, reader, earthsea, fantasy } = await library();
    const other = await admin.agent
      .post('/api/books')
      .send(bookInput({ title: 'Piranesi', authors: ['S. Clarke'], genreIds: [fantasy.id] }));
    await reader.agent.put(`/api/books/${other.body.id}/reviews/mine`).send({ rating: 5 });

    const response = await request(app).get(`/api/books/${earthsea.id}/related`);

    expect(titles(response).slice(2)).toEqual(['Piranesi', 'The Hobbit']);
  });

  it('never shows an unapproved book, and is a 404 for one the viewer cannot see', async () => {
    const { reader, earthsea, fantasy } = await library();
    const pending = await reader.agent
      .post('/api/books')
      .send(bookInput({ title: 'Secret', genreIds: [fantasy.id] }))
      .expect(201);

    expect(titles(await reader.agent.get(`/api/books/${earthsea.id}/related`))).not.toContain(
      'Secret',
    );
    await request(app).get(`/api/books/${pending.body.id}/related`).expect(404);
    await request(app).get('/api/books/not-a-uuid/related').expect(404);
  });
});

describe('GET /api/recommendations', () => {
  it.each([
    ['a favourite', (id: string) => [`/api/books/${id}/favourite`, {}] as const],
    ['a shelved book', (id: string) => [`/api/books/${id}/shelf`, { shelf: 'READ' }] as const],
    ['a 4-star review', (id: string) => [`/api/books/${id}/reviews/mine`, { rating: 4 }] as const],
  ])('learns from %s and does not recommend it back', async (_what, action) => {
    const { reader, earthsea } = await library();
    const [url, body] = action(earthsea.id);
    await reader.agent.put(url).send(body).expect(200);

    const response = await reader.agent.get('/api/recommendations').expect(200);

    expect(response.body.personalised).toBe(true);
    expect(titles(response)).toEqual(['Tehanu', 'The Dispossessed', 'The Hobbit']);
  });

  it('does not recommend more of what the reader rated poorly, even if it is on a shelf', async () => {
    const { reader, earthsea } = await library();
    await reader.agent.put(`/api/books/${earthsea.id}/shelf`).send({ shelf: 'READ' });
    await reader.agent.put(`/api/books/${earthsea.id}/reviews/mine`).send({ rating: 2 });

    const response = await reader.agent.get('/api/recommendations');

    expect(response.body.personalised).toBe(false);
    expect(titles(response)).not.toContain('Earthsea');
  });

  it('offers popular books to guests and new readers, best rated first', async () => {
    const { admin, reader, rome } = await library();
    await admin.agent.put(`/api/books/${rome.id}/reviews/mine`).send({ rating: 5 });

    for (const client of [request(app), reader.agent]) {
      const response = await client.get('/api/recommendations').expect(200);
      expect(response.body.personalised).toBe(false);
      expect(titles(response)[0]).toBe('Rome');
      expect(titles(response)).toHaveLength(5);
    }
  });

  it('keeps one reader’s taste out of another reader’s list', async () => {
    const { reader, earthsea } = await library();
    const other = await signedInAgent('other@example.com');
    await reader.agent.put(`/api/books/${earthsea.id}/favourite`).expect(200);

    const response = await other.agent.get('/api/recommendations');

    expect(response.body.personalised).toBe(false);
  });
});
