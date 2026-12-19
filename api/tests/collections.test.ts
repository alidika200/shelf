import type { Book, CollectionWithCount } from '@book-library/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { app, bookInput, createGenres, resetDatabase, signedInAgent } from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

/** Two approved books and two readers. */
async function library() {
  const [fantasy] = await createGenres('Fantasy');
  const admin = await signedInAgent('admin@example.com', 'ADMIN');
  const add = async (title: string) =>
    (
      await admin.agent
        .post('/api/books')
        .send(bookInput({ title, genreIds: [fantasy!.id] }))
        .expect(201)
    ).body as Book;
  return {
    admin,
    reader: await signedInAgent('reader@example.com'),
    other: await signedInAgent('other@example.com'),
    dune: await add('Dune'),
    cosmos: await add('Cosmos'),
  };
}

type Agent = Awaited<ReturnType<typeof library>>['reader']['agent'];

const create = async (agent: Agent, name: string) =>
  (await agent.post('/api/collections').send({ name }).expect(201)).body as { id: string };
const put = (agent: Agent, book: Book, ...collections: { id: string }[]) =>
  agent
    .put(`/api/books/${book.id}/collections`)
    .send({ collectionIds: collections.map((collection) => collection.id) });
const names = (items: { name: string }[]) => items.map((item) => item.name);

describe('managing collections', () => {
  it('creates, lists by name, renames and deletes a collection', async () => {
    const { reader } = await library();
    const summer = await create(reader.agent, '  Summer   2026 ');
    await create(reader.agent, 'book club');

    const list = await reader.agent.get('/api/collections').expect(200);
    expect(names(list.body.items)).toEqual(['book club', 'Summer 2026']);

    const renamed = await reader.agent
      .put(`/api/collections/${summer.id}`)
      .send({ name: 'Autumn' });
    expect(renamed.body).toEqual({ id: summer.id, name: 'Autumn' });
    await reader.agent.delete(`/api/collections/${summer.id}`).expect(204);
    await reader.agent.delete(`/api/collections/${summer.id}`).expect(404);
  });

  it('refuses a name the reader already uses, but not one another reader uses', async () => {
    const { reader, other } = await library();
    await create(reader.agent, 'Sci-Fi');
    const second = await create(reader.agent, 'Poetry');

    const duplicate = await reader.agent.post('/api/collections').send({ name: ' sci-fi ' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('NAME_TAKEN');
    await reader.agent.put(`/api/collections/${second.id}`).send({ name: 'SCI-FI' }).expect(409);
    // Changing only the capitals of its own name is not a clash.
    await reader.agent.put(`/api/collections/${second.id}`).send({ name: 'POETRY' }).expect(200);
    await create(other.agent, 'Sci-Fi');
  });

  it('creates one collection when the same name is sent several times at once', async () => {
    const { reader } = await library();

    const responses = await Promise.all(
      Array.from({ length: 6 }, () => reader.agent.post('/api/collections').send({ name: 'Once' })),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409, 409, 409, 409, 409,
    ]);
  });

  it('rejects an empty or over-long name, and a 51st collection', async () => {
    const { reader } = await library();
    for (const name of ['   ', 'x'.repeat(51)]) {
      const response = await reader.agent.post('/api/collections').send({ name });
      expect(response.status).toBe(400);
      expect(response.body.error.details[0].path).toBe('name');
    }
    await prisma.collection.createMany({
      data: Array.from({ length: 50 }, (_, n) => ({
        userId: reader.user.id,
        name: `List ${n}`,
        nameKey: `list ${n}`,
      })),
    });
    await reader.agent.post('/api/collections').send({ name: 'One more' }).expect(400);
  });
});

describe('putting books in collections', () => {
  it('adds a new book to My books as "want to read", and shows its collections on the book', async () => {
    const { reader, dune } = await library();
    const summer = await create(reader.agent, 'Summer');
    const club = await create(reader.agent, 'Book club');

    const response = await put(reader.agent, dune, summer, club).expect(200);

    expect(response.body.shelf).toBe('WANT_TO_READ');
    expect(names(response.body.collections)).toEqual(['Book club', 'Summer']);
    const book = await reader.agent.get(`/api/books/${dune.id}`);
    expect(book.body.myShelf).toBe('WANT_TO_READ');
    expect(names(book.body.myCollections)).toEqual(['Book club', 'Summer']);
  });

  it('keeps the shelf a book is on, replaces the whole set, and can be repeated', async () => {
    const { reader, dune } = await library();
    const summer = await create(reader.agent, 'Summer');
    const club = await create(reader.agent, 'Book club');
    await reader.agent.put(`/api/books/${dune.id}/shelf`).send({ shelf: 'READ' }).expect(200);

    await put(reader.agent, dune, summer).expect(200);
    await put(reader.agent, dune, club).expect(200);
    const repeated = await put(reader.agent, dune, club).expect(200);
    expect(repeated.body).toEqual({ shelf: 'READ', collections: [{ ...club }] });

    const emptied = await put(reader.agent, dune).expect(200);
    expect(emptied.body).toEqual({ shelf: 'READ', collections: [] });
  });

  it('does not shelve a book when it is put in no collection', async () => {
    const { reader, dune } = await library();

    const response = await put(reader.agent, dune).expect(200);

    expect(response.body).toEqual({ shelf: null, collections: [] });
  });

  it('empties a book from every collection when it leaves My books', async () => {
    const { reader, dune } = await library();
    await put(reader.agent, dune, await create(reader.agent, 'Summer')).expect(200);

    await reader.agent.delete(`/api/books/${dune.id}/shelf`).expect(200);

    expect((await reader.agent.get(`/api/books/${dune.id}`)).body.myCollections).toEqual([]);
    expect(await prisma.collectionBook.count()).toBe(0);
    expect(await prisma.collection.count()).toBe(1);
  });

  it('keeps the books in My books when their collection is deleted', async () => {
    const { reader, dune } = await library();
    const summer = await create(reader.agent, 'Summer');
    await put(reader.agent, dune, summer).expect(200);

    await reader.agent.delete(`/api/collections/${summer.id}`).expect(204);

    const book = await reader.agent.get(`/api/books/${dune.id}`);
    expect(book.body).toMatchObject({ myShelf: 'WANT_TO_READ', myCollections: [] });
  });

  it('counts and filters by collection, alone and together with a shelf', async () => {
    const { reader, dune, cosmos } = await library();
    const summer = await create(reader.agent, 'Summer');
    await put(reader.agent, dune, summer).expect(200);
    await put(reader.agent, cosmos, summer).expect(200);
    await reader.agent.put(`/api/books/${cosmos.id}/shelf`).send({ shelf: 'READ' }).expect(200);
    const find = async (query: Record<string, string>) =>
      (await reader.agent.get('/api/books').query({ collection: summer.id, ...query })).body;

    const list = await reader.agent.get('/api/collections');
    expect((list.body.items as CollectionWithCount[])[0]).toMatchObject({ bookCount: 2 });
    expect((await find({})).total).toBe(2);
    expect((await find({ shelf: 'read' })).items.map((book: Book) => book.title)).toEqual([
      'Cosmos',
    ]);
  });

  it('leaves a book that loses its approval out of the count and the list', async () => {
    const { admin, reader, dune } = await library();
    const summer = await create(reader.agent, 'Summer');
    await put(reader.agent, dune, summer).expect(200);

    await admin.agent.post(`/api/books/${dune.id}/reject`).expect(200);

    const list = await reader.agent.get('/api/collections');
    expect(list.body.items[0].bookCount).toBe(0);
    const books = await reader.agent.get('/api/books').query({ collection: summer.id });
    expect(books.body.total).toBe(0);
  });
});

describe('privacy', () => {
  it('hides a reader’s collections from everyone else', async () => {
    const { reader, other, dune } = await library();
    const summer = await create(reader.agent, 'Summer');
    await put(reader.agent, dune, summer).expect(200);

    expect((await other.agent.get('/api/collections')).body.items).toEqual([]);
    expect((await other.agent.get(`/api/books/${dune.id}`)).body.myCollections).toEqual([]);
    const books = await other.agent.get('/api/books').query({ collection: summer.id });
    expect(books.body.total).toBe(0);
    await other.agent.put(`/api/collections/${summer.id}`).send({ name: 'Mine' }).expect(404);
    await other.agent.delete(`/api/collections/${summer.id}`).expect(404);
    const stolen = await put(other.agent, dune, summer);
    expect(stolen.status).toBe(400);
    expect(stolen.body.error.details).toEqual([
      { path: 'collectionIds.0', message: 'Unknown collection' },
    ]);
  });

  it('asks guests to sign in', async () => {
    const { dune } = await library();
    const guest = request(app);

    await guest.get('/api/collections').expect(401);
    await guest.post('/api/collections').send({ name: 'Summer' }).expect(401);
    await guest.put(`/api/books/${dune.id}/collections`).send({ collectionIds: [] }).expect(401);
    await guest.get('/api/books').query({ collection: dune.id }).expect(401);
    expect((await guest.get(`/api/books/${dune.id}`)).body.myCollections).toEqual([]);
  });
});
