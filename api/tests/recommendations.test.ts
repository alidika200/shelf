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

/** Likes the given books by favouriting them. */
const like = async (
  agent: Awaited<ReturnType<typeof library>>['reader']['agent'],
  books: Book[],
) => {
  for (const book of books) await agent.put(`/api/books/${book.id}/favourite`).expect(200);
};

describe('GET /api/recommendations', () => {
  it('starts once a reader likes three books, counting down until then', async () => {
    const { reader, earthsea, hobbit, rome } = await library();
    const ask = async () => (await reader.agent.get('/api/recommendations').expect(200)).body;

    expect(await ask()).toMatchObject({ personalised: false, booksNeeded: 3 });
    await like(reader.agent, [hobbit, rome]);
    expect(await ask()).toMatchObject({ personalised: false, booksNeeded: 1 });
    await like(reader.agent, [earthsea]);

    const response = await ask();
    expect(response).toMatchObject({ personalised: true, booksNeeded: 0 });
    // Same author and a genre shared with two liked books, then the same author.
    expect(response.items.map((book: Book) => book.title)).toEqual(['Tehanu', 'The Dispossessed']);
    expect(response.reasons).toEqual({
      [response.items[0].id]: { type: 'author', name: 'Ursula K. Le Guin' },
      [response.items[1].id]: { type: 'author', name: 'Ursula K. Le Guin' },
    });
  });

  it('counts favourites, shelved books and reviews of 4 or more, but not poor ratings', async () => {
    const { reader, earthsea, hobbit, rome, tehanu } = await library();
    const needed = async () =>
      (await reader.agent.get('/api/recommendations').expect(200)).body.booksNeeded;

    await reader.agent.put(`/api/books/${earthsea.id}/shelf`).send({ shelf: 'READ' });
    expect(await needed()).toBe(2);
    await reader.agent.put(`/api/books/${hobbit.id}/reviews/mine`).send({ rating: 4 });
    expect(await needed()).toBe(1);
    await reader.agent.put(`/api/books/${rome.id}/reviews/mine`).send({ rating: 2 });
    expect(await needed()).toBe(1);
    // Disliking a shelved book takes it out of the count again.
    await reader.agent.put(`/api/books/${earthsea.id}/reviews/mine`).send({ rating: 1 });
    expect(await needed()).toBe(2);
    await like(reader.agent, [tehanu]);
    expect(await needed()).toBe(1);
  });

  it('starts at once for a reader who chose a genre, and explains why', async () => {
    const { reader, fantasy } = await library();
    await reader.agent
      .put('/api/preferences')
      .send({ genreIds: [fantasy.id] })
      .expect(200);

    const { body } = await reader.agent.get('/api/recommendations').expect(200);

    expect(body.personalised).toBe(true);
    expect(body.items.map((book: Book) => book.title).sort()).toEqual([
      'Earthsea',
      'Tehanu',
      'The Hobbit',
    ]);
    expect(Object.values(body.reasons)).toEqual(Array(3).fill({ type: 'genre', name: 'Fantasy' }));
  });

  it('holds at most two books by one author', async () => {
    const { admin, reader, fantasy } = await library();
    for (const title of ['Lavinia', 'Gifts', 'Voices']) {
      await admin.agent
        .post('/api/books')
        .send(bookInput({ title, genreIds: [fantasy.id] })) // also by Ursula K. Le Guin
        .expect(201);
    }
    await reader.agent
      .put('/api/preferences')
      .send({ genreIds: [fantasy.id] })
      .expect(200);

    const { body } = await reader.agent.get('/api/recommendations');

    const authors = body.items.map((book: Book) => book.authors[0]!.name);
    expect(authors.filter((name: string) => name === 'Ursula K. Le Guin')).toHaveLength(2);
    expect(authors).toContain('J. R. R. Tolkien');
  });

  it('offers popular books to guests and new readers, best rated first', async () => {
    const { admin, reader, rome } = await library();
    await admin.agent.put(`/api/books/${rome.id}/reviews/mine`).send({ rating: 5 });

    for (const client of [request(app), reader.agent]) {
      const response = await client.get('/api/recommendations').expect(200);
      expect(response.body.personalised).toBe(false);
      expect(titles(response)[0]).toBe('Rome');
      expect(response.body.reasons[rome.id]).toEqual({ type: 'popular', name: null });
    }
    expect((await request(app).get('/api/recommendations')).body.booksNeeded).toBe(0);
  });

  it('keeps one reader’s taste out of another reader’s list', async () => {
    const { reader, fantasy } = await library();
    const other = await signedInAgent('other@example.com');
    await reader.agent
      .put('/api/preferences')
      .send({ genreIds: [fantasy.id] })
      .expect(200);

    const response = await other.agent.get('/api/recommendations');

    expect(response.body.personalised).toBe(false);
    expect((await other.agent.get('/api/preferences')).body).toEqual({ genreIds: [] });
  });
});

describe('/api/preferences', () => {
  it('replaces the whole list, and an empty list clears it', async () => {
    const { reader } = await library();
    const [poetry, horror] = await createGenres('Poetry', 'Horror');
    const save = (...genreIds: string[]) => reader.agent.put('/api/preferences').send({ genreIds });

    expect((await reader.agent.get('/api/preferences')).body).toEqual({ genreIds: [] });
    await save(poetry!.id, poetry!.id).expect(200);
    expect((await save(horror!.id).expect(200)).body).toEqual({ genreIds: [horror!.id] });
    expect((await save().expect(200)).body).toEqual({ genreIds: [] });
  });

  it('rejects unknown genres, more than five, and guests', async () => {
    const { reader, fantasy } = await library();
    const unknown = '3f2b6c1e-8a4d-4c2b-9f1e-2d3c4b5a6f70';
    const send = (genreIds: string[]) => reader.agent.put('/api/preferences').send({ genreIds });

    const response = await send([fantasy.id, unknown]);
    expect(response.status).toBe(400);
    expect(response.body.error.details[0].path).toBe('genreIds.1');
    await send(Array(6).fill(fantasy.id)).expect(400);
    await request(app).get('/api/preferences').expect(401);
    await request(app).put('/api/preferences').send({ genreIds: [] }).expect(401);
    expect((await reader.agent.get('/api/preferences')).body).toEqual({ genreIds: [] });
  });
});
