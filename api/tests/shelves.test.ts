import type { Book, Page, ShelfCounts, ShelfStatus } from '@book-library/shared';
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

type Agent = Awaited<ReturnType<typeof signedInAgent>>['agent'];

const titles = (page: Page<Book>) => page.items.map((book) => book.title).sort();
const MISSING_ID = '3f2b6c1e-8a4d-4c2b-9f1e-2d3c4b5a6f70';

const shelve = (agent: Agent, book: Book, shelf: ShelfStatus) =>
  agent.put(`/api/books/${book.id}/shelf`).send({ shelf }).expect(200);

const myShelf = async (agent: Agent, book: Book) =>
  (await agent.get(`/api/books/${book.id}`).expect(200)).body.myShelf as ShelfStatus | null;

/** Three approved books added by one user, and a second user who owns none. */
async function library() {
  const [fantasy, scifi] = await createGenres('Fantasy', 'Science Fiction');
  const owner = await signedInAgent('owner@example.com');
  const reader = await signedInAgent('reader@example.com');
  const add = (title: string, genreId: string) =>
    owner.agent
      .post('/api/books')
      .send(bookInput({ title, genreIds: [genreId] }))
      .expect(201);

  const earthsea = (await add('A Wizard of Earthsea', fantasy!.id)).body as Book;
  const dune = (await add('Dune', scifi!.id)).body as Book;
  const hobbit = (await add('The Hobbit', fantasy!.id)).body as Book;
  await approveAllBooks();
  return { owner, reader, earthsea, dune, hobbit, fantasy: fantasy! };
}

describe('placing a book on a shelf', () => {
  it('adds a catalogue book to a shelf, and takes it off again', async () => {
    const { reader, earthsea } = await library();
    const url = `/api/books/${earthsea.id}/shelf`;

    expect(await myShelf(reader.agent, earthsea)).toBeNull();

    const added = await reader.agent.put(url).send({ shelf: 'WANT_TO_READ' }).expect(200);
    expect(added.body).toEqual({ shelf: 'WANT_TO_READ' });
    expect(await myShelf(reader.agent, earthsea)).toBe('WANT_TO_READ');

    const removed = await reader.agent.delete(url).expect(200);
    expect(removed.body).toEqual({ shelf: null });
    expect(await myShelf(reader.agent, earthsea)).toBeNull();
    expect(await prisma.shelfEntry.count()).toBe(0);
  });

  it('moves a book between shelves, keeping it on exactly one', async () => {
    const { reader, earthsea } = await library();

    await shelve(reader.agent, earthsea, 'WANT_TO_READ');
    await shelve(reader.agent, earthsea, 'READING');
    const moved = await shelve(reader.agent, earthsea, 'READ');

    expect(moved.body).toEqual({ shelf: 'READ' });
    expect(await myShelf(reader.agent, earthsea)).toBe('READ');
    expect(await prisma.shelfEntry.findMany({ select: { shelf: true } })).toEqual([
      { shelf: 'READ' },
    ]);
  });

  it('gives the same result however many times a request is repeated', async () => {
    const { reader, earthsea } = await library();
    const url = `/api/books/${earthsea.id}/shelf`;

    await reader.agent.put(url).send({ shelf: 'READING' }).expect(200);
    await reader.agent.put(url).send({ shelf: 'READING' }).expect(200);
    expect(await prisma.shelfEntry.count()).toBe(1);
    expect(await myShelf(reader.agent, earthsea)).toBe('READING');

    await reader.agent.delete(url).expect(200);
    // Also for a book that is on no shelf: the wanted state already holds.
    const again = await reader.agent.delete(url).expect(200);
    expect(again.body).toEqual({ shelf: null });
    expect(await prisma.shelfEntry.count()).toBe(0);
  });

  it('keeps a book on its shelf when the book is edited', async () => {
    const { reader, earthsea, fantasy } = await library();
    const admin = await signedInAgent('admin@example.com', 'ADMIN');
    await shelve(reader.agent, earthsea, 'READING');
    await shelve(admin.agent, earthsea, 'READ');

    const edited = await admin.agent
      .put(`/api/books/${earthsea.id}`)
      .send(bookInput({ title: 'A Wizard of Earthsea (revised)', genreIds: [fantasy.id] }))
      .expect(200);

    // The update response is for the editor, so it carries the editor's shelf.
    expect(edited.body.myShelf).toBe('READ');
    expect(await myShelf(reader.agent, earthsea)).toBe('READING');
  });

  it('removes shelf entries when the book is deleted', async () => {
    const { reader, earthsea, dune } = await library();
    // An admin, because a submitter can no longer delete an approved book.
    const admin = await signedInAgent('admin@example.com', 'ADMIN');
    await shelve(reader.agent, earthsea, 'READ');
    await shelve(reader.agent, dune, 'READ');

    await admin.agent.delete(`/api/books/${earthsea.id}`).expect(204);

    expect(await prisma.shelfEntry.count()).toBe(1);
    const list = await reader.agent.get('/api/books').query({ shelf: 'read' });
    expect(titles(list.body)).toEqual(['Dune']);
  });
});

describe('shelf privacy', () => {
  it('keeps each user’s shelves separate and shows none to guests', async () => {
    const { owner, reader, earthsea } = await library();
    await shelve(reader.agent, earthsea, 'READING');
    await shelve(owner.agent, earthsea, 'READ');

    expect(await myShelf(reader.agent, earthsea)).toBe('READING');
    expect(await myShelf(owner.agent, earthsea)).toBe('READ');

    const asGuest = await request(app).get(`/api/books/${earthsea.id}`).expect(200);
    expect(asGuest.body.myShelf).toBeNull();
    const guestList = await request(app).get('/api/books').expect(200);
    expect(guestList.body.items.map((book: Book) => book.myShelf)).toEqual([null, null, null]);
  });

  it('never lists or counts another user’s shelved books', async () => {
    const { owner, reader, earthsea, dune } = await library();
    await shelve(owner.agent, earthsea, 'READ');
    await shelve(owner.agent, dune, 'READING');

    const list = await reader.agent.get('/api/books').query({ shelf: 'any' }).expect(200);
    expect(list.body.total).toBe(0);
    const counts = await reader.agent.get('/api/shelves').expect(200);
    expect(counts.body).toEqual({ wantToRead: 0, reading: 0, read: 0, total: 0 });

    // One user taking a book off their shelf leaves everyone else's alone.
    await reader.agent.delete(`/api/books/${earthsea.id}/shelf`).expect(200);
    expect(await myShelf(owner.agent, earthsea)).toBe('READ');
  });

  it('requires a session to shelve, to filter by shelf and to read the counts', async () => {
    const { earthsea } = await library();
    const guest = request(app);

    await guest.put(`/api/books/${earthsea.id}/shelf`).send({ shelf: 'READ' }).expect(401);
    await guest.delete(`/api/books/${earthsea.id}/shelf`).expect(401);
    await guest.get('/api/books').query({ shelf: 'read' }).expect(401);
    await guest.get('/api/books').query({ shelf: 'any' }).expect(401);
    await guest.get('/api/shelves').expect(401);
    expect(await prisma.shelfEntry.count()).toBe(0);
  });
});

describe('shelf validation and missing books', () => {
  it('rejects an unknown shelf, a missing body and extra fields', async () => {
    const { reader, earthsea } = await library();
    const url = `/api/books/${earthsea.id}/shelf`;

    const unknown = await reader.agent.put(url).send({ shelf: 'ABANDONED' }).expect(400);
    expect(unknown.body.error.code).toBe('VALIDATION_ERROR');
    expect(unknown.body.error.details).toEqual([
      { path: 'shelf', message: 'Choose a shelf: WANT_TO_READ, READING or READ' },
    ]);

    // The body takes the constants only; the URL-style spelling is for the filter.
    await reader.agent.put(url).send({ shelf: 'want-to-read' }).expect(400);

    const empty = await reader.agent.put(url).send({}).expect(400);
    expect(empty.body.error.details[0].path).toBe('shelf');
    await reader.agent.put(url).expect(400);

    const extra = await reader.agent.put(url).send({ shelf: 'READ', userId: MISSING_ID });
    expect(extra.status).toBe(400);
    expect(extra.body.error.details).toEqual([{ path: 'userId', message: 'Unknown field' }]);

    expect(await prisma.shelfEntry.count()).toBe(0);
  });

  it('rejects an unknown shelf filter', async () => {
    const { reader } = await library();

    const response = await reader.agent.get('/api/books').query({ shelf: 'abandoned' }).expect(400);
    expect(response.body.error.details).toEqual([{ path: 'shelf', message: 'Unknown shelf' }]);
  });

  it('answers 404 for a book that does not exist', async () => {
    const { reader } = await library();

    await reader.agent.put(`/api/books/${MISSING_ID}/shelf`).send({ shelf: 'READ' }).expect(404);
    await reader.agent.put('/api/books/not-a-uuid/shelf').send({ shelf: 'READ' }).expect(404);
    await reader.agent.delete(`/api/books/${MISSING_ID}/shelf`).expect(404);
    await reader.agent.delete('/api/books/not-a-uuid/shelf').expect(404);
  });

  it('answers 404 for a pending book the viewer cannot see, but lets its submitter shelve it', async () => {
    const { owner, reader, fantasy } = await library();
    const pending = (
      await owner.agent
        .post('/api/books')
        .send(bookInput({ title: 'The Unreviewed Manuscript', genreIds: [fantasy.id] }))
        .expect(201)
    ).body as Book;
    expect(pending.status).toBe('PENDING');
    expect(pending.myShelf).toBeNull();
    const url = `/api/books/${pending.id}/shelf`;

    await reader.agent.put(url).send({ shelf: 'READ' }).expect(404);
    await reader.agent.delete(url).expect(404);
    expect(await prisma.shelfEntry.count()).toBe(0);

    await owner.agent.put(url).send({ shelf: 'READ' }).expect(200);
    expect(await myShelf(owner.agent, pending)).toBe('READ');
  });
});

describe('listing by shelf', () => {
  /** The reader's shelves: Earthsea wanted, Dune in progress, The Hobbit finished. */
  async function shelved() {
    const fixtures = await library();
    await shelve(fixtures.reader.agent, fixtures.earthsea, 'WANT_TO_READ');
    await shelve(fixtures.reader.agent, fixtures.dune, 'READING');
    await shelve(fixtures.reader.agent, fixtures.hobbit, 'READ');
    return fixtures;
  }

  it('filters the list to one shelf, or to any of them', async () => {
    const { reader, owner, earthsea } = await shelved();
    // Someone else's shelf must not leak into the reader's lists.
    await shelve(owner.agent, earthsea, 'READ');
    const list = async (shelf: string) =>
      (await reader.agent.get('/api/books').query({ shelf }).expect(200)).body as Page<Book>;

    const wanted = await list('want-to-read');
    expect(titles(wanted)).toEqual(['A Wizard of Earthsea']);
    expect(wanted.total).toBe(1);
    expect(wanted.items[0]!.myShelf).toBe('WANT_TO_READ');

    expect(titles(await list('reading'))).toEqual(['Dune']);
    expect(titles(await list('read'))).toEqual(['The Hobbit']);

    const any = await list('any');
    expect(titles(any)).toEqual(['A Wizard of Earthsea', 'Dune', 'The Hobbit']);
    expect(any.total).toBe(3);
  });

  it('accepts the constant in either case as well as the URL spelling', async () => {
    const { reader } = await shelved();

    for (const shelf of ['WANT_TO_READ', 'want_to_read', 'Want-To-Read']) {
      const list = await reader.agent.get('/api/books').query({ shelf }).expect(200);
      expect(titles(list.body)).toEqual(['A Wizard of Earthsea']);
    }
    const any = await reader.agent.get('/api/books').query({ shelf: 'ANY' }).expect(200);
    expect(any.body.total).toBe(3);
  });

  it('combines with search, other filters, sorting and pagination', async () => {
    const { reader, dune, hobbit } = await shelved();

    const searched = await reader.agent.get('/api/books').query({ shelf: 'any', q: 'dune' });
    expect(titles(searched.body)).toEqual(['Dune']);
    const missed = await reader.agent.get('/api/books').query({ shelf: 'read', q: 'dune' });
    expect(missed.body.total).toBe(0);

    const byGenre = await reader.agent.get('/api/books').query({ shelf: 'any', genres: 'fantasy' });
    expect(titles(byGenre.body)).toEqual(['A Wizard of Earthsea', 'The Hobbit']);

    await reader.agent.put(`/api/books/${dune.id}/favourite`).expect(200);
    await reader.agent.put(`/api/books/${hobbit.id}/favourite`).expect(200);
    const favouriteAndRead = await reader.agent
      .get('/api/books')
      .query({ shelf: 'read', favourites: 'true' });
    expect(titles(favouriteAndRead.body)).toEqual(['The Hobbit']);
    expect(favouriteAndRead.body.total).toBe(1);

    const first = await reader.agent
      .get('/api/books')
      .query({ shelf: 'any', sort: 'title', limit: 2 });
    expect(first.body.items.map((book: Book) => book.title)).toEqual([
      'A Wizard of Earthsea',
      'Dune',
    ]);
    expect(first.body.total).toBe(3);
    const second = await reader.agent
      .get('/api/books')
      .query({ shelf: 'any', sort: 'title', limit: 2, cursor: first.body.nextCursor });
    expect(second.body.items.map((book: Book) => book.title)).toEqual(['The Hobbit']);
    expect(second.body.nextCursor).toBeNull();
  });

  it('marks each book’s shelf in the unfiltered list', async () => {
    const { reader, hobbit } = await shelved();
    await reader.agent.delete(`/api/books/${hobbit.id}/shelf`).expect(200);

    const all = await reader.agent.get('/api/books').query({ sort: 'title' }).expect(200);
    expect(all.body.items.map((book: Book) => [book.title, book.myShelf])).toEqual([
      ['A Wizard of Earthsea', 'WANT_TO_READ'],
      ['Dune', 'READING'],
      ['The Hobbit', null],
    ]);
  });

  it('hides a shelved book while it is not approved, and brings it back afterwards', async () => {
    const { reader, hobbit } = await shelved();
    const admin = await signedInAgent('admin@example.com', 'ADMIN');
    const readShelf = () => reader.agent.get('/api/books').query({ shelf: 'read' }).expect(200);

    await admin.agent.post(`/api/books/${hobbit.id}/reject`).expect(200);
    expect((await readShelf()).body.total).toBe(0);
    expect((await reader.agent.get('/api/shelves')).body.read).toBe(0);
    await reader.agent.get(`/api/books/${hobbit.id}`).expect(404);

    // The entry is kept, so approving the book again restores the shelf.
    await admin.agent.post(`/api/books/${hobbit.id}/approve`).expect(200);
    expect(titles((await readShelf()).body)).toEqual(['The Hobbit']);
  });
});

describe('shelf counts', () => {
  it('counts the viewer’s books on each shelf, matching the filtered lists', async () => {
    const { reader, owner, earthsea, dune, hobbit } = await library();
    await shelve(reader.agent, earthsea, 'READ');
    await shelve(reader.agent, dune, 'READ');
    await shelve(reader.agent, hobbit, 'READING');
    await shelve(owner.agent, earthsea, 'WANT_TO_READ');

    const counts = (await reader.agent.get('/api/shelves').expect(200)).body as ShelfCounts;
    expect(counts).toEqual({ wantToRead: 0, reading: 1, read: 2, total: 3 });

    const total = async (shelf: string) =>
      (await reader.agent.get('/api/books').query({ shelf })).body.total as number;
    expect(await total('want-to-read')).toBe(counts.wantToRead);
    expect(await total('reading')).toBe(counts.reading);
    expect(await total('read')).toBe(counts.read);
    expect(await total('any')).toBe(counts.total);
  });

  it('leaves out the viewer’s own shelved book until it is approved', async () => {
    const { owner, fantasy } = await library();
    const pending = (
      await owner.agent
        .post('/api/books')
        .send(bookInput({ title: 'The Unreviewed Manuscript', genreIds: [fantasy.id] }))
        .expect(201)
    ).body as Book;
    await shelve(owner.agent, pending, 'READING');

    // The default list is the approved catalogue, and the counts label it.
    expect((await owner.agent.get('/api/shelves')).body.total).toBe(0);
    expect((await owner.agent.get('/api/books').query({ shelf: 'any' })).body.total).toBe(0);
    // Among the viewer's own submissions the shelf filter still applies.
    const mine = await owner.agent.get('/api/books').query({ shelf: 'reading', mine: 'true' });
    expect(titles(mine.body)).toEqual(['The Unreviewed Manuscript']);

    await approveAllBooks();
    expect((await owner.agent.get('/api/shelves')).body).toEqual({
      wantToRead: 0,
      reading: 1,
      read: 0,
      total: 1,
    });
  });

  it('accepts a double click on a book that is not on a shelf yet', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const { agent } = await signedInAgent('double@example.com', 'ADMIN');
    const book = await agent.post('/api/books').send(bookInput({ genreIds: [fantasy!.id] }));
    const url = `/api/books/${book.body.id}/shelf`;

    const responses = await Promise.all(
      Array.from({ length: 8 }, () => agent.put(url).send({ shelf: 'READING' })),
    );

    expect(responses.map((response) => response.status)).toEqual(Array(8).fill(200));
    expect(await prisma.shelfEntry.count()).toBe(1);
  });
});
