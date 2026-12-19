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

describe('roles and ownership', () => {
  it('lets a guest read but not write', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const { agent } = await signedInAgent('owner@example.com');
    const created = await agent.post('/api/books').send(bookInput({ genreIds: [fantasy!.id] }));
    await approveAllBooks();

    const guest = request(app);
    const list = await guest.get('/api/books').expect(200);
    expect(list.body.items[0].permissions).toEqual({
      canEdit: false,
      canDelete: false,
      canReview: false,
    });
    await guest.get(`/api/books/${created.body.id}`).expect(200);

    const write = await guest.post('/api/books').send(bookInput({ genreIds: [fantasy!.id] }));
    expect(write.status).toBe(401);
    expect(write.body.error.code).toBe('UNAUTHENTICATED');
    await guest.put(`/api/books/${created.body.id}`).send({}).expect(401);
    await guest.delete(`/api/books/${created.body.id}`).expect(401);
  });

  it('lets a user change their own book but not someone else’s', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const owner = await signedInAgent('owner@example.com');
    const other = await signedInAgent('other@example.com');
    const input = bookInput({ genreIds: [fantasy!.id] });
    const created = await owner.agent.post('/api/books').send(input).expect(201);
    const url = `/api/books/${created.body.id}`;

    expect(created.body.permissions).toEqual({ canEdit: true, canDelete: true, canReview: false });
    expect(created.body.createdBy.id).toBe(owner.user.id);

    // The owner changes and removes their own books while they await review.
    // (What changes once a book is approved is covered in moderation.test.ts.)
    await owner.agent
      .put(url)
      .send({ ...input, title: 'Renamed' })
      .expect(200);
    const withdrawn = await owner.agent
      .post('/api/books')
      .send({ ...input, title: 'Second thoughts' })
      .expect(201);
    await owner.agent.delete(`/api/books/${withdrawn.body.id}`).expect(204);
    await owner.agent.get(`/api/books/${withdrawn.body.id}`).expect(404);

    // Once the book is public, the other user sees it as read-only and the
    // server enforces it.
    await approveAllBooks();
    const seenByOther = await other.agent.get(url);
    expect(seenByOther.body.permissions).toEqual({
      canEdit: false,
      canDelete: false,
      canReview: false,
    });
    const update = await other.agent.put(url).send({ ...input, title: 'Hijacked' });
    expect(update.status).toBe(403);
    expect(update.body.error.code).toBe('FORBIDDEN');
    await other.agent.delete(url).expect(403);

    const unchanged = await owner.agent.get(url);
    expect(unchanged.body.title).toBe('Renamed');
  });

  it('lets an admin change and delete any book', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const owner = await signedInAgent('owner@example.com');
    const admin = await signedInAgent('admin@example.com', 'ADMIN');
    const input = bookInput({ genreIds: [fantasy!.id] });
    const created = await owner.agent.post('/api/books').send(input);
    const url = `/api/books/${created.body.id}`;

    const seenByAdmin = await admin.agent.get(url);
    expect(seenByAdmin.body.permissions).toEqual({
      canEdit: true,
      canDelete: true,
      canReview: true,
    });

    const updated = await admin.agent.put(url).send({ ...input, title: 'Edited by admin' });
    expect(updated.status).toBe(200);
    // Editing does not transfer ownership.
    expect(updated.body.createdBy.id).toBe(owner.user.id);

    await admin.agent.delete(url).expect(204);
  });
});

describe('creating and updating books', () => {
  it('reuses an existing author regardless of case and spacing, and creates new ones once', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const { agent } = await signedInAgent('owner@example.com');

    const first = await agent
      .post('/api/books')
      .send(bookInput({ genreIds: [fantasy!.id], authors: ['Ursula K. Le Guin'] }));
    const second = await agent.post('/api/books').send(
      bookInput({
        genreIds: [fantasy!.id],
        title: 'The Tombs of Atuan',
        authors: ['  ursula k.   le guin ', 'New Co-Author', 'new co-author'],
      }),
    );

    expect(second.status).toBe(201);
    expect(second.body.authors.map((author: { name: string }) => author.name)).toEqual([
      'Ursula K. Le Guin', // the spelling entered first is kept
      'New Co-Author',
    ]);
    expect(second.body.authors[0].id).toBe(first.body.authors[0].id);
    expect(await prisma.author.count()).toBe(2);
  });

  it('keeps the search index in step when a book’s authors change', async () => {
    const [fantasy] = await createGenres('Fantasy');
    // An admin, so the book is in the public list the moment it is added.
    const { agent } = await signedInAgent('owner@example.com', 'ADMIN');
    const input = bookInput({ genreIds: [fantasy!.id], authors: ['Ursula K. Le Guin'] });
    const created = await agent.post('/api/books').send(input);

    const before = await agent.get('/api/books').query({ q: 'guin' });
    expect(before.body.total).toBe(1);

    await agent
      .put(`/api/books/${created.body.id}`)
      .send({ ...input, authors: ['Terry Pratchett'] })
      .expect(200);

    const oldAuthor = await agent.get('/api/books').query({ q: 'guin' });
    const newAuthor = await agent.get('/api/books').query({ q: 'pratchett' });
    expect(oldAuthor.body.total).toBe(0);
    expect(newAuthor.body.total).toBe(1);

    const row = await prisma.book.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(row.authorNames).toBe('Terry Pratchett');
  });

  it('replaces every field on update, clearing ones that are left out', async () => {
    const [fantasy, horror] = await createGenres('Fantasy', 'Horror');
    const { agent } = await signedInAgent('owner@example.com');
    const created = await agent.post('/api/books').send(
      bookInput({
        genreIds: [fantasy!.id],
        coverUrl: 'https://example.com/cover.jpg',
      }),
    );

    const updated = await agent.put(`/api/books/${created.body.id}`).send({
      title: 'Only a title',
      authors: ['Someone Else'],
      genreIds: [horror!.id],
      coverUrl: '', // a cleared form field
    });

    expect(updated.body).toMatchObject({
      title: 'Only a title',
      description: null,
      coverUrl: null,
      publishedYear: null,
    });
    expect(updated.body.genres.map((genre: { slug: string }) => genre.slug)).toEqual(['horror']);
  });

  it('rejects unknown genres and invalid fields without creating anything', async () => {
    const { agent } = await signedInAgent('owner@example.com');
    const unknownGenre = await agent
      .post('/api/books')
      .send(bookInput({ genreIds: ['3f2b6c1e-8a4d-4c2b-9f1e-2d3c4b5a6f70'] }));
    expect(unknownGenre.status).toBe(400);
    expect(unknownGenre.body.error.details).toEqual([
      { path: 'genreIds.0', message: 'Unknown genre' },
    ]);

    const invalid = await agent.post('/api/books').send({
      title: '',
      authors: [],
      genreIds: [],
      coverUrl: 'javascript:alert(1)',
      publishedYear: 1968.5,
    });
    expect(invalid.status).toBe(400);
    const paths = invalid.body.error.details.map((detail: { path: string }) => detail.path);
    expect(paths).toEqual(
      expect.arrayContaining(['title', 'authors', 'genreIds', 'coverUrl', 'publishedYear']),
    );

    expect(await prisma.book.count()).toBe(0);
    // The transaction rolled back, so no author was left behind either.
    expect(await prisma.author.count()).toBe(0);
  });

  it('answers 404 for a missing or malformed id', async () => {
    await request(app).get('/api/books/3f2b6c1e-8a4d-4c2b-9f1e-2d3c4b5a6f70').expect(404);
    await request(app).get('/api/books/not-a-uuid').expect(404);
  });
});

describe('listing, search and filters', () => {
  /** Five books by one owner plus one by another user. */
  async function library() {
    const [fantasy, horror, science] = await createGenres('Fantasy', 'Horror', 'Science');
    const owner = await signedInAgent('owner@example.com');
    const other = await signedInAgent('other@example.com');
    const add = (agent: typeof owner.agent, overrides: Parameters<typeof bookInput>[0]) =>
      agent.post('/api/books').send(bookInput(overrides)).expect(201);

    await add(owner.agent, {
      title: 'Harry Potter and the Philosopher’s Stone',
      description: 'A boy discovers he is a wizard.',
      authors: ['J. K. Rowling'],
      publishedYear: 1997,
      genreIds: [fantasy!.id],
    });
    await add(owner.agent, {
      title: 'Dracula',
      description: 'A vampire travels to England. Running through it is dread.',
      authors: ['Bram Stoker'],
      publishedYear: 1897,
      genreIds: [horror!.id],
    });
    await add(owner.agent, {
      title: 'Frankenstein',
      description: 'A scientist builds a creature. Harry is not in this one.',
      authors: ['Mary Shelley'],
      publishedYear: 1818,
      genreIds: [horror!.id, science!.id],
    });
    await add(owner.agent, {
      title: 'Cosmos',
      description: 'A tour of the universe.',
      authors: ['Carl Sagan'],
      publishedYear: 1980,
      genreIds: [science!.id],
    });
    await add(owner.agent, {
      title: 'An Undated Tale',
      description: null,
      authors: ['Anonymous'],
      publishedYear: null,
      genreIds: [fantasy!.id],
    });
    await add(other.agent, {
      title: 'Brief Answers',
      description: 'Short essays on big questions.',
      authors: ['Stephen Hawking'],
      publishedYear: 2018,
      genreIds: [science!.id],
    });
    await approveAllBooks();

    return { owner, other, genres: { fantasy: fantasy!, horror: horror!, science: science! } };
  }

  const list = (query: Record<string, string | number>) =>
    request(app).get('/api/books').query(query).expect(200);

  it('matches a partially typed word', async () => {
    await library();
    const response = await list({ q: 'harr' });

    expect(titles(response.body)).toContain('Harry Potter and the Philosopher’s Stone');
  });

  it('ranks a title match above a description match', async () => {
    await library();
    const response = await list({ q: 'harry' });

    expect(titles(response.body)).toEqual([
      'Harry Potter and the Philosopher’s Stone',
      'Frankenstein',
    ]);
  });

  it('matches different forms of a word and searches author names', async () => {
    await library();

    expect(titles((await list({ q: 'wizards' })).body)).toEqual([
      'Harry Potter and the Philosopher’s Stone',
    ]);
    expect(titles((await list({ q: 'run' })).body)).toEqual(['Dracula']);
    expect(titles((await list({ q: 'rowling' })).body)).toEqual([
      'Harry Potter and the Philosopher’s Stone',
    ]);
    expect(titles((await list({ q: 'carl sag' })).body)).toEqual(['Cosmos']);
  });

  it('treats search syntax characters as plain text', async () => {
    await library();
    for (const q of ["'); DROP TABLE books;--", '& | ! :* ( )', '"unclosed', '   ']) {
      await list({ q });
    }
    expect(await prisma.book.count()).toBe(6);
  });

  it('filters by any of several genres', async () => {
    await library();
    const response = await list({ genres: 'horror,science', sort: 'title' });

    expect(titles(response.body)).toEqual(['Brief Answers', 'Cosmos', 'Dracula', 'Frankenstein']);
    expect(response.body.total).toBe(4);
  });

  it('filters by author and by year range, and combines filters with search', async () => {
    const { genres } = await library();
    const sagan = await prisma.author.findFirstOrThrow({ where: { name: 'Carl Sagan' } });

    expect(titles((await list({ authorId: sagan.id })).body)).toEqual(['Cosmos']);
    expect(titles((await list({ yearFrom: 1800, yearTo: 1900, sort: 'year' })).body)).toEqual([
      'Dracula',
      'Frankenstein',
    ]);
    expect(titles((await list({ q: 'harry', genres: genres.horror.slug })).body)).toEqual([
      'Frankenstein',
    ]);
  });

  it('sorts by title, by year with undated books last, and newest first by default', async () => {
    await library();

    expect(titles((await list({ sort: 'title' })).body)).toEqual([
      'An Undated Tale',
      'Brief Answers',
      'Cosmos',
      'Dracula',
      'Frankenstein',
      'Harry Potter and the Philosopher’s Stone',
    ]);
    const byYear = titles((await list({ sort: 'year' })).body);
    expect(byYear[0]).toBe('Brief Answers');
    expect(byYear.at(-1)).toBe('An Undated Tale');
    expect(titles((await list({})).body)[0]).toBe('Brief Answers'); // added last
  });

  it('shows only the signed-in user’s books with mine=true, and refuses guests', async () => {
    const { other } = await library();

    const mine = await other.agent.get('/api/books').query({ mine: 'true' });
    expect(titles(mine.body)).toEqual(['Brief Answers']);

    const guest = await request(app).get('/api/books').query({ mine: 'true' });
    expect(guest.status).toBe(401);
  });

  it('pages through every book exactly once', async () => {
    await library();
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;

    do {
      const response = await list({ sort: 'title', limit: 4, ...(cursor ? { cursor } : {}) });
      expect(response.body.total).toBe(6);
      seen.push(...titles(response.body));
      cursor = response.body.nextCursor ?? undefined;
      pages += 1;
    } while (cursor);

    expect(pages).toBe(2);
    expect(seen).toHaveLength(6);
    expect(new Set(seen).size).toBe(6);
  });

  it('rejects an invalid cursor, limit or unknown parameter', async () => {
    await request(app).get('/api/books').query({ cursor: 'garbage' }).expect(400);
    await request(app).get('/api/books').query({ limit: 500 }).expect(400);
    await request(app).get('/api/books').query({ sortBy: 'title' }).expect(400);
  });
});

describe('genres and authors', () => {
  it('lists genres with how many books each has', async () => {
    const [fantasy] = await createGenres('Fantasy', 'Horror');
    const { agent } = await signedInAgent('owner@example.com');
    await agent.post('/api/books').send(bookInput({ genreIds: [fantasy!.id] }));
    await approveAllBooks();

    const response = await request(app).get('/api/genres').expect(200);

    expect(response.body.items).toEqual([
      { id: expect.any(String), name: 'Fantasy', slug: 'fantasy', bookCount: 1 },
      { id: expect.any(String), name: 'Horror', slug: 'horror', bookCount: 0 },
    ]);
  });

  it('suggests authors by any part of the name, ignoring case', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const { agent } = await signedInAgent('owner@example.com');
    await agent
      .post('/api/books')
      .send(bookInput({ genreIds: [fantasy!.id], authors: ['Ursula K. Le Guin', 'Bram Stoker'] }));
    await approveAllBooks();

    const response = await request(app).get('/api/authors').query({ q: 'LE GU' });

    expect(response.body.items).toEqual([{ id: expect.any(String), name: 'Ursula K. Le Guin' }]);
  });
});
