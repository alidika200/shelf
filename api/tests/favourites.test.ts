import type { Book, Page } from '@book-library/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import {
  app,
  approveAllBooks,
  bookInput,
  createGenres,
  resetDatabase,
  signedInAgent,
} from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

const titles = (page: Page<Book>) => page.items.map((book) => book.title);

/** Two approved books added by one user, and a second user who owns neither. */
async function library() {
  const [fantasy] = await createGenres('Fantasy');
  const owner = await signedInAgent('owner@example.com');
  const reader = await signedInAgent('reader@example.com');
  const add = (title: string) =>
    owner.agent
      .post('/api/books')
      .send(bookInput({ title, genreIds: [fantasy!.id] }))
      .expect(201);

  const earthsea = (await add('A Wizard of Earthsea')).body as Book;
  const dune = (await add('Dune')).body as Book;
  await approveAllBooks();
  return { owner, reader, earthsea, dune };
}

describe('favourites', () => {
  it('lets a signed-in user favourite a book they do not own, and remove it again', async () => {
    const { reader, earthsea } = await library();
    const url = `/api/books/${earthsea.id}`;

    expect((await reader.agent.get(url)).body.isFavourite).toBe(false);

    const added = await reader.agent.put(`${url}/favourite`).expect(200);
    expect(added.body).toEqual({ isFavourite: true });
    expect((await reader.agent.get(url)).body.isFavourite).toBe(true);

    const removed = await reader.agent.delete(`${url}/favourite`).expect(200);
    expect(removed.body).toEqual({ isFavourite: false });
    expect((await reader.agent.get(url)).body.isFavourite).toBe(false);
  });

  it('gives the same result however many times a request is repeated', async () => {
    const { reader, earthsea } = await library();
    const url = `/api/books/${earthsea.id}/favourite`;

    await reader.agent.put(url).expect(200);
    await reader.agent.put(url).expect(200);
    expect(await prisma.favourite.count()).toBe(1);

    await reader.agent.delete(url).expect(200);
    await reader.agent.delete(url).expect(200);
    expect(await prisma.favourite.count()).toBe(0);
  });

  it('keeps each user’s favourites separate and shows none to guests', async () => {
    const { owner, reader, earthsea } = await library();
    await reader.agent.put(`/api/books/${earthsea.id}/favourite`).expect(200);

    const asReader = await reader.agent.get(`/api/books/${earthsea.id}`);
    const asOwner = await owner.agent.get(`/api/books/${earthsea.id}`);
    const asGuest = await request(app).get(`/api/books/${earthsea.id}`);

    expect(asReader.body.isFavourite).toBe(true);
    expect(asOwner.body.isFavourite).toBe(false);
    expect(asGuest.body.isFavourite).toBe(false);
  });

  it('filters the list to the viewer’s favourites and combines with other filters', async () => {
    const { owner, reader, earthsea, dune } = await library();
    await reader.agent.put(`/api/books/${earthsea.id}/favourite`).expect(200);
    await owner.agent.put(`/api/books/${dune.id}/favourite`).expect(200);

    const mine = await reader.agent.get('/api/books').query({ favourites: 'true' });
    expect(titles(mine.body)).toEqual(['A Wizard of Earthsea']);
    expect(mine.body.total).toBe(1);
    expect(mine.body.items[0].isFavourite).toBe(true);

    const searched = await reader.agent.get('/api/books').query({ favourites: 'true', q: 'dune' });
    expect(searched.body.total).toBe(0);

    // The unfiltered list still marks which books are favourites.
    const all = await reader.agent.get('/api/books').query({ sort: 'title' });
    expect(all.body.items.map((book: Book) => [book.title, book.isFavourite])).toEqual([
      ['A Wizard of Earthsea', true],
      ['Dune', false],
    ]);
  });

  it('requires a session to favourite or to filter by favourites', async () => {
    const { earthsea } = await library();
    const guest = request(app);

    await guest.put(`/api/books/${earthsea.id}/favourite`).expect(401);
    await guest.delete(`/api/books/${earthsea.id}/favourite`).expect(401);
    await guest.get('/api/books').query({ favourites: 'true' }).expect(401);
    expect(await prisma.favourite.count()).toBe(0);
  });

  it('answers 404 for a book that does not exist', async () => {
    const { reader } = await library();

    await reader.agent.put('/api/books/3f2b6c1e-8a4d-4c2b-9f1e-2d3c4b5a6f70/favourite').expect(404);
    await reader.agent.put('/api/books/not-a-uuid/favourite').expect(404);
  });

  it('removes favourites when the book is deleted', async () => {
    const { reader, earthsea } = await library();
    // An admin, because a submitter can no longer delete an approved book.
    const admin = await signedInAgent('admin@example.com', 'ADMIN');
    await reader.agent.put(`/api/books/${earthsea.id}/favourite`).expect(200);

    await admin.agent.delete(`/api/books/${earthsea.id}`).expect(204);

    expect(await prisma.favourite.count()).toBe(0);
    const list = await reader.agent.get('/api/books').query({ favourites: 'true' });
    expect(list.body.total).toBe(0);
  });
});
