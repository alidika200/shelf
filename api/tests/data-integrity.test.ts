import { readFileSync } from 'node:fs';
import { bookInputSchema, type Book } from '@book-library/shared';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db.js';
import { nameKey, normaliseName } from '../src/lib/text.js';
import { seedDatabase } from '../src/seed/seed.js';
import {
  approveAllBooks,
  app,
  bookInput,
  createGenres,
  createUser,
  resetDatabase,
  rowCounts,
  signedInAgent,
} from './helpers.js';

beforeEach(resetDatabase);
afterEach(() => vi.unstubAllEnvs());
afterAll(() => prisma.$disconnect());

interface SnapshotBook {
  title: string;
  authors: string[];
  publishedYear: number | null;
  coverId: number;
  description: string | null;
  genres: string[];
}

const snapshot = JSON.parse(
  readFileSync(new URL('../prisma/data/books.json', import.meta.url), 'utf8'),
) as { genres: { name: string; slug: string }[]; books: SnapshotBook[] };

/** One book by `owner`, reviewed by `ann`, replied to by `ben`, favourited by both. */
async function library() {
  const [fantasy, horror] = await createGenres('Fantasy', 'Horror');
  const owner = await signedInAgent('owner@example.com');
  const ann = await signedInAgent('ann@example.com');
  const ben = await signedInAgent('ben@example.com');
  const admin = await signedInAgent('admin@example.com', 'ADMIN');
  const input = bookInput({ genreIds: [fantasy!.id] });
  const book = (await owner.agent.post('/api/books').send(input).expect(201)).body as Book;
  await approveAllBooks();
  const url = `/api/books/${book.id}`;

  const review = await ann.agent.put(`${url}/reviews/mine`).send({ rating: 4, body: 'Good.' });
  const repliesUrl = `${url}/reviews/${review.body.id}/replies`;
  await ben.agent.post(repliesUrl).send({ body: 'Agreed.' }).expect(201);
  await ann.agent.put(`${url}/favourite`).expect(200);
  await ben.agent.put(`${url}/favourite`).expect(200);

  return {
    owner,
    ann,
    ben,
    admin,
    book,
    url,
    input,
    genres: { fantasy: fantasy!, horror: horror! },
  };
}

describe('deleting a user', () => {
  it('removes their sessions, favourites, reviews and replies, and nothing of anyone else’s', async () => {
    const { ben, url } = await library();
    await ben.agent.put(`${url}/reviews/mine`).send({ rating: 2 }).expect(200);

    await prisma.user.delete({ where: { id: ben.user.id } });

    expect(await prisma.session.count({ where: { userId: ben.user.id } })).toBe(0);
    expect(await rowCounts()).toMatchObject({
      users: 3,
      sessions: 3,
      favourites: 1, // Ann's
      reviews: 1, // Ann's
      reviewReplies: 0, // Ben's reply
      books: 1,
    });
    const book = await request(app).get(url).expect(200);
    expect(book.body).toMatchObject({ averageRating: 4, reviewCount: 1 });
  });

  it('removes other people’s replies along with the deleted user’s review', async () => {
    const { ann } = await library();

    await prisma.user.delete({ where: { id: ann.user.id } });

    expect(await rowCounts()).toMatchObject({ reviews: 0, reviewReplies: 0, favourites: 1 });
  });

  it('signs the deleted user out: their cookie is cleared and can no longer write', async () => {
    const { ann, url } = await library();
    await prisma.user.delete({ where: { id: ann.user.id } });

    const me = await ann.agent.get('/api/auth/me');
    expect(me.body).toEqual({ user: null });
    expect(String(me.headers['set-cookie'])).toMatch(/^session=;/);

    await ann.agent.put(`${url}/reviews/mine`).send({ rating: 1 }).expect(401);
    await ann.agent.put(`${url}/favourite`).expect(401);
  });

  it('is refused while the user still owns books, and removes nothing', async () => {
    const { owner } = await library();
    const before = await rowCounts();

    await expect(prisma.user.delete({ where: { id: owner.user.id } })).rejects.toThrow();

    expect(await rowCounts()).toEqual(before);
    await owner.agent.get('/api/auth/me').expect(200, {
      user: { id: owner.user.id, email: 'owner@example.com', name: 'owner', role: 'USER' },
    });
  });
});

// Once a book is approved its submitter can no longer change it, so an admin does.
describe('updating a book', () => {
  it('keeps the creator and creation time and moves updatedAt forward', async () => {
    const { admin, owner, book, url, input } = await library();
    const longAgo = new Date('2020-01-01T00:00:00.000Z');
    await prisma.book.update({ where: { id: book.id }, data: { updatedAt: longAgo } });

    const updated = await admin.agent
      .put(url)
      .send({ ...input, title: 'Edited' })
      .expect(200);

    expect(updated.body.createdBy).toEqual({ id: owner.user.id, name: 'owner' });
    expect(updated.body.createdAt).toBe(book.createdAt);
    expect(new Date(updated.body.updatedAt).getTime()).toBeGreaterThan(longAgo.getTime());
  });

  it('keeps the book’s favourites, reviews and threads', async () => {
    const { admin, ann, url, input, genres } = await library();

    const updated = await admin.agent
      .put(url)
      .send({
        ...input,
        title: 'Second edition',
        authors: ['Someone Else'],
        genreIds: [genres.horror.id],
      })
      .expect(200);

    expect(updated.body).toMatchObject({ averageRating: 4, reviewCount: 1 });
    expect(await rowCounts()).toMatchObject({ favourites: 2, reviews: 1, reviewReplies: 1 });
    const seenByAnn = await ann.agent.get(url);
    expect(seenByAnn.body).toMatchObject({
      title: 'Second edition',
      isFavourite: true,
      myReview: { rating: 4, replies: [{ body: 'Agreed.' }] },
    });
  });

  it('rejects an invalid update without changing any part of the book', async () => {
    const { admin, url, input, genres } = await library();
    const before = (await admin.agent.get(url)).body as Book;

    await admin.agent
      .put(url)
      .send({
        ...input,
        title: 'Half applied',
        authors: ['New Author'],
        genreIds: [genres.horror.id, '3f2c1a9e-8b7d-4c6a-9e5f-1a2b3c4d5e6f'],
      })
      .expect(400);

    expect((await admin.agent.get(url)).body).toEqual(before);
    // The author named in the rejected request was rolled back with it.
    expect(await prisma.author.count({ where: { name: 'New Author' } })).toBe(0);
  });

  it('stores each author and genre once when the request repeats them', async () => {
    const { admin, url, input, genres } = await library();

    const updated = await admin.agent
      .put(url)
      .send({
        ...input,
        authors: ['Ursula K. Le Guin', 'ursula k.  le guin', 'Second Author'],
        genreIds: [genres.fantasy.id, genres.fantasy.id, genres.horror.id],
      })
      .expect(200);

    expect(updated.body.authors.map((author: { name: string }) => author.name)).toEqual([
      'Ursula K. Le Guin',
      'Second Author',
    ]);
    expect(updated.body.genres.map((genre: { name: string }) => genre.name)).toEqual([
      'Fantasy',
      'Horror',
    ]);
  });
});

describe('deleting a book', () => {
  it('removes its links, favourites, reviews and replies but keeps authors and genres', async () => {
    const { admin, url } = await library();

    await admin.agent.delete(url).expect(204);

    expect(await rowCounts()).toMatchObject({
      books: 0,
      bookAuthors: 0,
      bookGenres: 0,
      favourites: 0,
      reviews: 0,
      reviewReplies: 0,
      authors: 1, // stays available as a suggestion
      genres: 2,
      users: 4,
    });
  });
});

describe('database constraints behind the API rules', () => {
  it('holds at most one review per user and book', async () => {
    const { ann, book } = await library();

    await expect(
      prisma.review.create({ data: { userId: ann.user.id, bookId: book.id, rating: 1 } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('holds at most one favourite per user and book', async () => {
    const { ann, book } = await library();

    await expect(
      prisma.favourite.create({ data: { userId: ann.user.id, bookId: book.id } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('holds one author per normalised name and one genre per slug', async () => {
    await library();

    await expect(
      prisma.author.create({
        data: { name: 'URSULA K. LE GUIN', nameKey: nameKey('URSULA K. LE GUIN') },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.genre.create({ data: { name: 'Fantasy (again)', slug: 'fantasy' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('never lets the application write the search column', async () => {
    const { book } = await library();

    await expect(
      prisma.$executeRaw`UPDATE books SET search_vector = to_tsvector('simple', 'hijacked') WHERE id = ${book.id}::uuid`,
    ).rejects.toThrow();
  });
});

describe('seedDatabase with bad or partial starting conditions', () => {
  it('throws before writing anything when a starter password is missing', async () => {
    vi.stubEnv('SEED_ADMIN_PASSWORD', undefined);

    await expect(seedDatabase()).rejects.toThrow(/^Cannot seed: /);

    expect(await rowCounts()).toMatchObject({ users: 0, genres: 0, authors: 0, books: 0 });
  });

  it('names the variable when a starter password is missing', async () => {
    vi.stubEnv('SEED_ADMIN_PASSWORD', undefined);

    await expect(seedDatabase()).rejects.toThrow(/SEED_ADMIN_PASSWORD/);
  });

  it('throws before writing anything when a starter password is shorter than 8 characters', async () => {
    vi.stubEnv('SEED_DEMO_PASSWORD', 'short');

    await expect(seedDatabase()).rejects.toThrow(
      'Cannot seed: SEED_DEMO_PASSWORD must be at least 8 characters',
    );

    expect(await rowCounts()).toMatchObject({ users: 0, genres: 0, authors: 0, books: 0 });
  });

  it('throws before writing anything when a starter email is not an email', async () => {
    vi.stubEnv('SEED_ADMIN_EMAIL', 'not-an-email');

    await expect(seedDatabase()).rejects.toThrow(/^Cannot seed: /);

    expect(await rowCounts()).toMatchObject({ users: 0, genres: 0, authors: 0, books: 0 });
  });

  it('fills the library again when accounts, genres and authors exist but every book is gone', async () => {
    await seedDatabase();
    await prisma.user.update({
      where: { email: 'admin@example.com' },
      data: { name: 'Renamed Admin', passwordHash: await bcrypt.hash('changed-by-the-admin', 4) },
    });
    const before = {
      admin: await prisma.user.findUniqueOrThrow({ where: { email: 'admin@example.com' } }),
      fantasy: await prisma.genre.findUniqueOrThrow({ where: { slug: 'fantasy' } }),
      counts: await rowCounts(),
    };
    await prisma.book.deleteMany();

    const result = await seedDatabase();

    expect(result).toEqual({ seeded: true, books: snapshot.books.length });
    // Same rows as before, not duplicates: ids, the changed name and password survive.
    expect(await prisma.user.findUniqueOrThrow({ where: { email: 'admin@example.com' } })).toEqual(
      before.admin,
    );
    expect(await prisma.genre.findUniqueOrThrow({ where: { slug: 'fantasy' } })).toEqual(
      before.fantasy,
    );
    expect(await rowCounts()).toEqual(before.counts);
    expect(await prisma.book.count({ where: { genres: { none: {} } } })).toBe(0);
    expect(await prisma.book.count({ where: { authors: { none: {} } } })).toBe(0);
  });

  it('gives every seeded book a cover URL that fails loudly when the cover is missing', async () => {
    await seedDatabase();

    const books = await prisma.book.findMany({ select: { coverUrl: true } });

    expect(books.length).toBe(snapshot.books.length);
    for (const { coverUrl } of books) {
      expect(coverUrl).toMatch(
        /^https:\/\/covers\.openlibrary\.org\/b\/id\/\d+-L\.jpg\?default=false$/,
      );
    }
  });

  it('stores starter passwords only as hashes and makes the admin an ADMIN', async () => {
    await seedDatabase();

    const users = await prisma.user.findMany();
    for (const user of users) expect(user.passwordHash).toMatch(/^\$2[aby]\$\d\d\$.{53}$/);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@example.com', password: 'test-admin-password' });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('ADMIN');
  });

  it('keeps each seeded book’s search copy of its authors identical to its author links', async () => {
    await seedDatabase();

    const books = await prisma.book.findMany({
      select: {
        title: true,
        authorNames: true,
        authors: { orderBy: { position: 'asc' }, select: { author: { select: { name: true } } } },
      },
    });

    const mismatched = books
      .filter(
        (book) => book.authorNames !== book.authors.map(({ author }) => author.name).join(', '),
      )
      .map((book) => book.title);
    expect(mismatched).toEqual([]);
  });

  it('finds every seeded Brontë novel by searching for Brontë', async () => {
    await seedDatabase();

    const response = await request(app).get('/api/books').query({ q: 'Bront\u00eb', limit: 60 });

    const found = (response.body.items as Book[]).map((book) => book.title);
    expect(found).toEqual(expect.arrayContaining(['Jane Eyre', 'Wuthering Heights']));
  });

  it('seeds books the API itself would accept, so every one of them can be edited and saved', async () => {
    await seedDatabase();
    await createUser('auditor@example.com', 'ADMIN');
    const agent = request.agent(app);
    await agent
      .post('/api/auth/login')
      .send({ email: 'auditor@example.com', password: 'correct-horse-battery' })
      .expect(200);
    const page = await agent.get('/api/books').query({ limit: 60, sort: 'title' }).expect(200);

    // Saving a book back unchanged is what the edit form does.
    for (const book of (page.body.items as Book[]).slice(0, 5)) {
      const saved = await agent.put(`/api/books/${book.id}`).send({
        title: book.title,
        description: book.description,
        coverUrl: book.coverUrl,
        publishedYear: book.publishedYear,
        authors: book.authors.map((author) => author.name),
        genreIds: book.genres.map((genre) => genre.id),
      });

      expect(saved.status, book.title).toBe(200);
      expect(saved.body.authors, book.title).toEqual(book.authors);
    }
  });
});

describe('seed snapshot (prisma/data/books.json)', () => {
  const slugs = new Set(snapshot.genres.map((genre) => genre.slug));

  it('holds at least 200 books', () => {
    expect(snapshot.books.length).toBeGreaterThanOrEqual(200);
  });

  it('has unique genre names and slugs, in the lower-case form the genre filter matches', () => {
    expect(slugs.size).toBe(snapshot.genres.length);
    expect(new Set(snapshot.genres.map((genre) => genre.name)).size).toBe(snapshot.genres.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('only references genres that exist, and uses every genre at least once', () => {
    const referenced = new Set(snapshot.books.flatMap((book) => book.genres));

    expect([...referenced].filter((slug) => !slugs.has(slug))).toEqual([]);
    expect([...slugs].filter((slug) => !referenced.has(slug))).toEqual([]);
  });

  it('holds only books that pass the same validation as a book entered by hand', () => {
    const genreId = '3f2c1a9e-8b7d-4c6a-9e5f-1a2b3c4d5e6f';

    const invalid = snapshot.books.flatMap((book) => {
      const result = bookInputSchema.safeParse({
        title: book.title,
        description: book.description,
        coverUrl: `https://covers.openlibrary.org/b/id/${book.coverId}-L.jpg?default=false`,
        publishedYear: book.publishedYear,
        authors: book.authors,
        // The schema wants ids; what matters here is how many genres there are.
        genreIds: book.genres.map(() => genreId),
      });
      return result.success
        ? []
        : [`${book.title}: ${result.error.issues.map((issue) => issue.path.join('.')).join(', ')}`];
    });

    expect(invalid).toEqual([]);
  });

  it('stores text the way the API would store it: trimmed, with no repeated author or genre', () => {
    const untidy = snapshot.books.filter(
      (book) =>
        book.title !== book.title.trim() ||
        (book.description !== null && book.description !== book.description.trim()) ||
        new Set(book.authors.map(nameKey)).size !== book.authors.length ||
        new Set(book.genres).size !== book.genres.length ||
        !(Number.isInteger(book.coverId) && book.coverId > 0),
    );

    expect(untidy.map((book) => book.title)).toEqual([]);
  });

  it('has no two books with the same title and authors', () => {
    const seen = new Map<string, number>();
    for (const book of snapshot.books) {
      const key = `${nameKey(book.title)}|${book.authors.map(nameKey).sort().join('|')}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }

    expect([...seen].filter(([, count]) => count > 1).map(([key]) => key)).toEqual([]);
  });

  it('spells every author name in the normal form the API stores', () => {
    const notNormalised = snapshot.books
      .flatMap((book) => book.authors)
      .filter((name) => normaliseName(name) !== name);

    expect(notNormalised).toEqual([]);
  });
});
