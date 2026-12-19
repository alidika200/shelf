import type { Book, Page, Review } from '@book-library/shared';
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

/** Three books by one owner, two other readers and an admin. */
async function library() {
  const [fantasy] = await createGenres('Fantasy');
  const owner = await signedInAgent('owner@example.com');
  const ann = await signedInAgent('ann@example.com');
  const ben = await signedInAgent('ben@example.com');
  const admin = await signedInAgent('admin@example.com', 'ADMIN');
  const add = async (title: string) =>
    (
      await owner.agent
        .post('/api/books')
        .send(bookInput({ title, genreIds: [fantasy!.id] }))
        .expect(201)
    ).body as Book;

  const earthsea = await add('A Wizard of Earthsea');
  const dune = await add('Dune');
  const cosmos = await add('Cosmos');
  // Submitted by a user, so pending until approved; these tests are about
  // reviews of books that are already in the public catalogue.
  await approveAllBooks();
  return { owner, ann, ben, admin, earthsea, dune, cosmos };
}

const reviewsUrl = (book: Book) => `/api/books/${book.id}/reviews`;

describe('writing a review', () => {
  it('starts a book with no rating and no review of the viewer’s own', async () => {
    const { earthsea } = await library();

    expect(earthsea).toMatchObject({ averageRating: null, reviewCount: 0, myReview: null });
  });

  it('saves a rating with text and reports it on the book', async () => {
    const { ann, earthsea } = await library();

    const saved = await ann.agent
      .put(`${reviewsUrl(earthsea)}/mine`)
      .send({ rating: 5, body: '  A quiet masterpiece.  ' })
      .expect(200);

    expect(saved.body).toMatchObject({
      id: expect.any(String),
      rating: 5,
      body: 'A quiet masterpiece.',
      author: { id: ann.user.id, name: 'ann' },
      permissions: { canDelete: true },
    });

    const book = await ann.agent.get(`/api/books/${earthsea.id}`);
    expect(book.body).toMatchObject({ averageRating: 5, reviewCount: 1 });
    expect(book.body.myReview.id).toBe(saved.body.id);
  });

  it('accepts a rating on its own', async () => {
    const { ann, earthsea } = await library();

    const saved = await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 3, body: '' });

    expect(saved.status).toBe(200);
    expect(saved.body.body).toBeNull();
  });

  it('replaces the user’s earlier review instead of adding a second', async () => {
    const { ann, earthsea } = await library();
    const first = await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 2 });
    const second = await ann.agent
      .put(`${reviewsUrl(earthsea)}/mine`)
      .send({ rating: 4, body: 'Better on a second read.' });

    expect(second.body.id).toBe(first.body.id);
    expect(await prisma.review.count()).toBe(1);

    const book = await ann.agent.get(`/api/books/${earthsea.id}`);
    expect(book.body).toMatchObject({ averageRating: 4, reviewCount: 1 });
    expect(book.body.myReview).toMatchObject({ rating: 4, body: 'Better on a second read.' });
  });

  it('averages ratings from different users to one decimal place', async () => {
    const { owner, ann, ben, earthsea } = await library();
    await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 5 });
    await ben.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 4 });
    await owner.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 4 });

    const asGuest = await request(app).get(`/api/books/${earthsea.id}`);

    expect(asGuest.body).toMatchObject({ averageRating: 4.3, reviewCount: 3, myReview: null });
  });

  it('rejects ratings outside 1 to 5, fractions and over-long text', async () => {
    const { ann, earthsea } = await library();
    const url = `${reviewsUrl(earthsea)}/mine`;

    for (const body of [{ rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: '5' }, {}]) {
      const response = await ann.agent.put(url).send(body);
      expect(response.status).toBe(400);
      expect(response.body.error.details[0].path).toBe('rating');
    }
    const tooLong = await ann.agent.put(url).send({ rating: 3, body: 'x'.repeat(2001) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.details[0].path).toBe('body');

    expect(await prisma.review.count()).toBe(0);
  });

  it('is refused by the database too if a rating is out of range', async () => {
    const { ann, earthsea } = await library();

    await expect(
      prisma.review.create({ data: { userId: ann.user.id, bookId: earthsea.id, rating: 9 } }),
    ).rejects.toThrow();
  });

  it('requires a session and an existing book', async () => {
    const { ann, earthsea } = await library();

    await request(app)
      .put(`${reviewsUrl(earthsea)}/mine`)
      .send({ rating: 5 })
      .expect(401);
    await ann.agent
      .put('/api/books/3f2b6c1e-8a4d-4c2b-9f1e-2d3c4b5a6f70/reviews/mine')
      .send({ rating: 5 })
      .expect(404);
    await request(app).get('/api/books/not-a-uuid/reviews').expect(404);
  });
});

describe('reading reviews', () => {
  it('lists a book’s reviews for anyone, most recent first, in pages', async () => {
    const { owner, ann, ben, earthsea, dune } = await library();
    await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 5, body: 'First' });
    await ben.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 3, body: 'Second' });
    await owner.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 4, body: 'Third' });
    await ann.agent.put(`${reviewsUrl(dune)}/mine`).send({ rating: 1, body: 'Other book' });

    const first = await request(app).get(reviewsUrl(earthsea)).query({ limit: 2 }).expect(200);
    const page: Page<Review> = first.body;
    expect(page.total).toBe(3);
    expect(page.items.map((review) => review.body)).toEqual(['Third', 'Second']);
    expect(page.items.every((review) => review.permissions.canDelete === false)).toBe(true);

    const second = await request(app)
      .get(reviewsUrl(earthsea))
      .query({ limit: 2, cursor: page.nextCursor! });
    expect(second.body.items.map((review: Review) => review.body)).toEqual(['First']);
    expect(second.body.nextCursor).toBeNull();
  });

  it('shows ratings in the book list and sorts by highest rated, unreviewed books last', async () => {
    const { ann, ben, earthsea, dune } = await library();
    await ann.agent.put(`${reviewsUrl(dune)}/mine`).send({ rating: 5 });
    await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 4 });
    await ben.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 3 });

    const response = await ann.agent.get('/api/books').query({ sort: 'rating' }).expect(200);

    expect(
      response.body.items.map((book: Book) => [
        book.title,
        book.averageRating,
        book.reviewCount,
        book.myReview?.rating ?? null,
      ]),
    ).toEqual([
      ['Dune', 5, 1, 5],
      ['A Wizard of Earthsea', 3.5, 2, 4],
      ['Cosmos', null, 0, null],
    ]);
  });
});

describe('deleting a review', () => {
  it('lets the author delete their own review but not someone else’s', async () => {
    const { ann, ben, earthsea } = await library();
    const review = await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 5 });
    const url = `${reviewsUrl(earthsea)}/${review.body.id}`;

    const seenByBen = await ben.agent.get(reviewsUrl(earthsea));
    expect(seenByBen.body.items[0].permissions.canDelete).toBe(false);
    const refused = await ben.agent.delete(url);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('FORBIDDEN');
    await request(app).delete(url).expect(401);

    await ann.agent.delete(url).expect(204);
    await ann.agent.delete(url).expect(404);

    const book = await ann.agent.get(`/api/books/${earthsea.id}`);
    expect(book.body).toMatchObject({ averageRating: null, reviewCount: 0, myReview: null });
  });

  it('lets an admin delete any review', async () => {
    const { ann, admin, earthsea } = await library();
    const review = await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 1 });

    const seenByAdmin = await admin.agent.get(reviewsUrl(earthsea));
    expect(seenByAdmin.body.items[0].permissions.canDelete).toBe(true);

    await admin.agent.delete(`${reviewsUrl(earthsea)}/${review.body.id}`).expect(204);
    expect(await prisma.review.count()).toBe(0);
  });

  it('does not delete a review through another book’s URL', async () => {
    const { ann, earthsea, dune } = await library();
    const review = await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 5 });

    await ann.agent.delete(`${reviewsUrl(dune)}/${review.body.id}`).expect(404);
    expect(await prisma.review.count()).toBe(1);
  });

  it('removes a book’s reviews when the book is deleted', async () => {
    const { admin, ann, earthsea } = await library();
    await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 5 });

    // An approved book can only be deleted by an admin.
    await admin.agent.delete(`/api/books/${earthsea.id}`).expect(204);

    expect(await prisma.review.count()).toBe(0);
  });
});

describe('replying to a review', () => {
  /** Ann reviews Earthsea; returns the URL of that review's thread. */
  async function thread() {
    const fixture = await library();
    const review = await fixture.ann.agent
      .put(`${reviewsUrl(fixture.earthsea)}/mine`)
      .send({ rating: 4, body: 'Slow start, great ending.' });
    const repliesUrl = `${reviewsUrl(fixture.earthsea)}/${review.body.id}/replies`;
    return { ...fixture, review: review.body as Review, repliesUrl };
  }

  it('starts a review with an empty thread', async () => {
    const { review } = await thread();

    expect(review.replies).toEqual([]);
  });

  it('adds replies in the order they were written and shows them to everyone', async () => {
    const { ann, ben, owner, earthsea, repliesUrl } = await thread();

    const first = await ben.agent.post(repliesUrl).send({ body: '  Agreed about the ending.  ' });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      id: expect.any(String),
      body: 'Agreed about the ending.',
      author: { id: ben.user.id, name: 'ben' },
      permissions: { canDelete: true },
    });
    await owner.agent.post(repliesUrl).send({ body: 'Thanks for reading it.' }).expect(201);
    // The review's author can answer in their own thread.
    await ann.agent.post(repliesUrl).send({ body: 'Might reread it.' }).expect(201);

    const asGuest = await request(app).get(reviewsUrl(earthsea));
    expect(asGuest.body.items[0].replies.map((reply: { body: string }) => reply.body)).toEqual([
      'Agreed about the ending.',
      'Thanks for reading it.',
      'Might reread it.',
    ]);

    // The viewer's own review on the book carries the same thread.
    const book = await ann.agent.get(`/api/books/${earthsea.id}`);
    expect(book.body.myReview.replies).toHaveLength(3);
  });

  it('keeps the thread when the review is edited', async () => {
    const { ann, ben, earthsea, repliesUrl } = await thread();
    await ben.agent.post(repliesUrl).send({ body: 'Agreed.' }).expect(201);

    const edited = await ann.agent.put(`${reviewsUrl(earthsea)}/mine`).send({ rating: 5 });

    expect(edited.body.replies.map((reply: { body: string }) => reply.body)).toEqual(['Agreed.']);
  });

  it('rejects an empty or over-long reply, guests, and unknown reviews', async () => {
    const { ben, earthsea, dune, review, repliesUrl } = await thread();

    for (const body of [{ body: '   ' }, { body: 'x'.repeat(1001) }, {}]) {
      const response = await ben.agent.post(repliesUrl).send(body);
      expect(response.status).toBe(400);
      expect(response.body.error.details[0].path).toBe('body');
    }
    await request(app).post(repliesUrl).send({ body: 'Hello' }).expect(401);
    await ben.agent
      .post(`${reviewsUrl(earthsea)}/3f2b6c1e-8a4d-4c2b-9f1e-2d3c4b5a6f70/replies`)
      .send({ body: 'Hello' })
      .expect(404);
    // The right review id under the wrong book.
    await ben.agent
      .post(`${reviewsUrl(dune)}/${review.id}/replies`)
      .send({ body: 'Hello' })
      .expect(404);

    expect(await prisma.reviewReply.count()).toBe(0);
  });

  it('lets the author or an admin delete a reply, and nobody else', async () => {
    const { ann, ben, admin, repliesUrl } = await thread();
    const mine = await ben.agent.post(repliesUrl).send({ body: 'First' });
    const other = await ben.agent.post(repliesUrl).send({ body: 'Second' });

    // Ann wrote the review, but that does not let her delete replies to it.
    const refused = await ann.agent.delete(`${repliesUrl}/${mine.body.id}`);
    expect(refused.status).toBe(403);
    await request(app).delete(`${repliesUrl}/${mine.body.id}`).expect(401);

    await ben.agent.delete(`${repliesUrl}/${mine.body.id}`).expect(204);
    await ben.agent.delete(`${repliesUrl}/${mine.body.id}`).expect(404);
    await admin.agent.delete(`${repliesUrl}/${other.body.id}`).expect(204);

    expect(await prisma.reviewReply.count()).toBe(0);
  });

  it('removes the thread with its review', async () => {
    const { ann, ben, earthsea, review, repliesUrl } = await thread();
    await ben.agent.post(repliesUrl).send({ body: 'Agreed.' }).expect(201);

    await ann.agent.delete(`${reviewsUrl(earthsea)}/${review.id}`).expect(204);

    expect(await prisma.reviewReply.count()).toBe(0);
  });
});

describe('reviews on books that are not approved', () => {
  /** A book its submitter can see but the public cannot. */
  async function pendingBook() {
    const [fantasy] = await createGenres('Fantasy');
    const owner = await signedInAgent('owner@example.com');
    const reader = await signedInAgent('reader@example.com');
    const volunteer = await signedInAgent('volunteer@example.com', 'VOLUNTEER');
    const book = (
      await owner.agent
        .post('/api/books')
        .send(bookInput({ genreIds: [fantasy!.id] }))
        .expect(201)
    ).body as Book;
    return { owner, reader, volunteer, book };
  }

  it('hides a pending book’s reviews from people who cannot see the book', async () => {
    const { reader, book } = await pendingBook();

    await request(app).get(reviewsUrl(book)).expect(404);
    await reader.agent.get(reviewsUrl(book)).expect(404);
    const write = await reader.agent.put(`${reviewsUrl(book)}/mine`).send({ rating: 5 });
    expect(write.status).toBe(404);
  });

  it('does not let even the submitter or a volunteer rate a book before it is approved', async () => {
    const { owner, volunteer, book } = await pendingBook();

    // They can see the book, so the refusal is an explained 403, not a 404.
    await owner.agent.get(reviewsUrl(book)).expect(200);
    const byOwner = await owner.agent.put(`${reviewsUrl(book)}/mine`).send({ rating: 5 });
    expect(byOwner.status).toBe(403);
    expect(byOwner.body.error.code).toBe('FORBIDDEN');
    await volunteer.agent
      .put(`${reviewsUrl(book)}/mine`)
      .send({ rating: 5 })
      .expect(403);
    expect(await prisma.review.count()).toBe(0);

    await volunteer.agent.post(`/api/books/${book.id}/approve`).expect(200);
    await owner.agent
      .put(`${reviewsUrl(book)}/mine`)
      .send({ rating: 5 })
      .expect(200);
  });

  it('keeps reviews but stops showing them publicly when an approved book is rejected', async () => {
    const { reader, volunteer, book } = await pendingBook();
    await volunteer.agent.post(`/api/books/${book.id}/approve`).expect(200);
    await reader.agent
      .put(`${reviewsUrl(book)}/mine`)
      .send({ rating: 4 })
      .expect(200);

    await volunteer.agent.post(`/api/books/${book.id}/reject`).send({ reason: 'Duplicate' });

    await reader.agent.get(reviewsUrl(book)).expect(404);
    expect(await prisma.review.count()).toBe(1);
    const queue = await volunteer.agent.get(`/api/books/${book.id}`);
    expect(queue.body).toMatchObject({ status: 'REJECTED', averageRating: 4, reviewCount: 1 });
  });
});
