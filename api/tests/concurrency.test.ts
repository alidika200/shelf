import type { Book } from '@book-library/shared';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import {
  approveAllBooks,
  app,
  bookInput,
  createGenres,
  createUser,
  PASSWORD,
  resetDatabase,
  signedInAgent,
} from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

/**
 * What happens when the same thing is asked for several times at once: a double
 * click, a retry racing the original, two tabs. Two properties are checked
 * separately for each write:
 *   - the data ends up right (one row, never two);
 *   - every request gets a proper answer (no 500).
 */

const PARALLEL = 8;

const atOnce = (send: (index: number) => PromiseLike<Response>) =>
  Promise.all(Array.from({ length: PARALLEL }, (_, index) => send(index)));

const statuses = (responses: Response[]) => responses.map((response) => response.status).sort();

async function oneBook() {
  const [fantasy] = await createGenres('Fantasy');
  const owner = await signedInAgent('owner@example.com');
  const reader = await signedInAgent('reader@example.com');
  const admin = await signedInAgent('admin@example.com', 'ADMIN');
  const book = (
    await owner.agent
      .post('/api/books')
      .send(bookInput({ genreIds: [fantasy!.id] }))
      .expect(201)
  ).body as Book;
  await approveAllBooks();
  return { owner, reader, admin, book, fantasy: fantasy!, url: `/api/books/${book.id}` };
}

describe('adding the same new author from several requests at once', () => {
  const addBooks = async () => {
    const { owner, fantasy } = await oneBook();
    return atOnce((index) =>
      owner.agent.post('/api/books').send(
        bookInput({
          title: `Book ${index}`,
          // Two spellings of one name, to show the race is on the normalised key.
          authors: [index % 2 === 0 ? 'Octavia E. Butler' : '  octavia  e. BUTLER '],
          genreIds: [fantasy.id],
        }),
      ),
    );
  };

  it('never creates the author twice, and links every book that was saved to that one author', async () => {
    const responses = await addBooks();

    const authors = await prisma.author.findMany({ where: { nameKey: 'octavia e. butler' } });
    expect(authors).toHaveLength(1);
    const saved = responses.filter((response) => response.status === 201);
    expect(saved.length).toBeGreaterThanOrEqual(1);
    for (const response of saved) {
      expect(response.body.authors).toEqual([{ id: authors[0]!.id, name: authors[0]!.name }]);
    }
    // A request that failed left nothing half-written behind.
    expect(await prisma.book.count({ where: { title: { startsWith: 'Book ' } } })).toBe(
      saved.length,
    );
  });

  it('saves every one of those books', async () => {
    const responses = await addBooks();

    expect(statuses(responses)).toEqual(Array(PARALLEL).fill(201));
  });
});

describe('favouriting the same book from several requests at once', () => {
  it('stores one favourite', async () => {
    const { reader, url } = await oneBook();

    await atOnce(() => reader.agent.put(`${url}/favourite`));

    expect(await prisma.favourite.count()).toBe(1);
    expect((await reader.agent.get(url)).body.isFavourite).toBe(true);
  });

  it('answers every request with the same success', async () => {
    const { reader, url } = await oneBook();

    const responses = await atOnce(() => reader.agent.put(`${url}/favourite`));

    expect(statuses(responses)).toEqual(Array(PARALLEL).fill(200));
  });

  it('answers every request when the book is already a favourite, or is being removed', async () => {
    const { reader, url } = await oneBook();
    await reader.agent.put(`${url}/favourite`).expect(200);

    const again = await atOnce(() => reader.agent.put(`${url}/favourite`));
    expect(statuses(again)).toEqual(Array(PARALLEL).fill(200));
    expect(await prisma.favourite.count()).toBe(1);

    const removed = await atOnce(() => reader.agent.delete(`${url}/favourite`));
    expect(statuses(removed)).toEqual(Array(PARALLEL).fill(200));
    expect(await prisma.favourite.count()).toBe(0);
  });
});

describe('submitting a review several times at once', () => {
  it('stores one review per user and book', async () => {
    const { reader, url } = await oneBook();

    await atOnce((index) =>
      reader.agent.put(`${url}/reviews/mine`).send({ rating: (index % 5) + 1 }),
    );

    expect(await prisma.review.count()).toBe(1);
    expect((await request(app).get(url)).body.reviewCount).toBe(1);
  });

  it('answers every submission with the saved review', async () => {
    const { reader, url } = await oneBook();

    const responses = await atOnce((index) =>
      reader.agent.put(`${url}/reviews/mine`).send({ rating: (index % 5) + 1 }),
    );

    expect(statuses(responses)).toEqual(Array(PARALLEL).fill(200));
  });

  it('accepts simultaneous edits of an existing review and keeps one of them', async () => {
    const { reader, url } = await oneBook();
    await reader.agent.put(`${url}/reviews/mine`).send({ rating: 1 }).expect(200);

    const responses = await atOnce((index) =>
      reader.agent.put(`${url}/reviews/mine`).send({ rating: 2 + (index % 4) }),
    );

    expect(statuses(responses)).toEqual(Array(PARALLEL).fill(200));
    const reviews = await prisma.review.findMany();
    expect(reviews).toHaveLength(1);
    expect([2, 3, 4, 5]).toContain(reviews[0]!.rating);
  });

  it('counts reviews from different users arriving together', async () => {
    const { url } = await oneBook();
    const readers = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => signedInAgent(`reader${n}@example.com`)),
    );

    const responses = await Promise.all(
      readers.map(({ agent }, index) =>
        agent.put(`${url}/reviews/mine`).send({ rating: index + 1 }),
      ),
    );

    expect(statuses(responses)).toEqual([200, 200, 200, 200, 200]);
    expect((await request(app).get(url)).body).toMatchObject({ averageRating: 3, reviewCount: 5 });
  });
});

describe('deleting the same thing twice at once', () => {
  it('answers 204 once and 404 to the rest when a review is deleted twice at once', async () => {
    const { reader, url } = await oneBook();
    const review = await reader.agent.put(`${url}/reviews/mine`).send({ rating: 3 }).expect(200);

    const responses = await atOnce(() => reader.agent.delete(`${url}/reviews/${review.body.id}`));

    expect(statuses(responses)).toEqual([204, ...Array(PARALLEL - 1).fill(404)]);
  });

  it('answers 204 once and 404 to the rest when a reply is deleted twice at once', async () => {
    const { owner, reader, url } = await oneBook();
    const review = await reader.agent.put(`${url}/reviews/mine`).send({ rating: 3 }).expect(200);
    const repliesUrl = `${url}/reviews/${review.body.id}/replies`;
    const reply = await owner.agent.post(repliesUrl).send({ body: 'Thanks.' }).expect(201);

    const responses = await atOnce(() => owner.agent.delete(`${repliesUrl}/${reply.body.id}`));

    expect(statuses(responses)).toEqual([204, ...Array(PARALLEL - 1).fill(404)]);
  });

  it('answers 204 once and 404 to the rest when a book is deleted twice at once', async () => {
    const { admin, url } = await oneBook();

    const responses = await atOnce(() => admin.agent.delete(url));

    expect(statuses(responses)).toEqual([204, ...Array(PARALLEL - 1).fill(404)]);
  });

  it('removes the row exactly once whatever each request was told', async () => {
    const { admin, reader, url } = await oneBook();
    const review = await reader.agent.put(`${url}/reviews/mine`).send({ rating: 3 }).expect(200);

    const reviewDeletes = await atOnce(() =>
      reader.agent.delete(`${url}/reviews/${review.body.id}`),
    );
    const bookDeletes = await atOnce(() => admin.agent.delete(url));

    expect(reviewDeletes.filter((response) => response.status === 204)).toHaveLength(1);
    expect(bookDeletes.filter((response) => response.status === 204)).toHaveLength(1);
    expect(await prisma.review.count()).toBe(0);
    expect(await prisma.book.count()).toBe(0);
  });
});

describe('accounts and sessions under concurrency', () => {
  it('creates one account when the same email registers several times at once', async () => {
    const responses = await atOnce(() =>
      request(app)
        .post('/api/auth/register')
        .send({ email: 'same@example.com', password: PASSWORD, firstName: 'Same' }),
    );

    expect(statuses(responses)).toEqual([201, ...Array(PARALLEL - 1).fill(409)]);
    expect(await prisma.user.count()).toBe(1);
    // Only the request that created the account was signed in.
    expect(await prisma.session.count()).toBe(1);
    for (const refused of responses.filter((response) => response.status === 409)) {
      expect(refused.body.error.code).toBe('EMAIL_TAKEN');
      expect(refused.headers['set-cookie']).toBeUndefined();
    }
  });

  it('gives each simultaneous sign-in its own working session', async () => {
    await createUser('reader@example.com');

    const responses = await atOnce(() =>
      request(app)
        .post('/api/auth/login')
        .send({ email: 'reader@example.com', password: PASSWORD }),
    );

    expect(statuses(responses)).toEqual(Array(PARALLEL).fill(200));
    const cookies = responses.map(
      (response) => (response.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!,
    );
    expect(new Set(cookies).size).toBe(PARALLEL);
    expect(await prisma.session.count()).toBe(PARALLEL);
    for (const cookie of cookies) {
      const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
      expect(me.body.user.email).toBe('reader@example.com');
    }
  });

  it('ends only the session that signed out', async () => {
    await createUser('reader@example.com');
    const signIn = async () => {
      const agent = request.agent(app);
      await agent
        .post('/api/auth/login')
        .send({ email: 'reader@example.com', password: PASSWORD })
        .expect(200);
      return agent;
    };
    const [laptop, phone] = [await signIn(), await signIn()];

    await laptop.post('/api/auth/logout').expect(204);

    expect((await laptop.get('/api/auth/me')).body).toEqual({ user: null });
    expect((await phone.get('/api/auth/me')).body.user.email).toBe('reader@example.com');
  });
});
