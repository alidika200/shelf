import type { Book, Page } from '@book-library/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { app, bookInput, createGenres, resetDatabase, signedInAgent } from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

type Agent = Awaited<ReturnType<typeof signedInAgent>>['agent'];

const titles = (page: Page<Book>) => page.items.map((book) => book.title).sort();
const MISSING_ID = '3f2b6c1e-8a4d-4c2b-9f1e-2d3c4b5a6f70';

/**
 * One person in each role, one approved book and one book the submitter has
 * just sent in. Everything is set up through the API, as the roles would.
 */
async function library() {
  const [fantasy, horror] = await createGenres('Fantasy', 'Horror');
  const submitter = await signedInAgent('submitter@example.com');
  const reader = await signedInAgent('reader@example.com');
  const volunteer = await signedInAgent('volunteer@example.com', 'VOLUNTEER');
  const admin = await signedInAgent('admin@example.com', 'ADMIN');

  const input = bookInput({
    title: 'The Unreviewed Manuscript',
    description: 'Nobody has checked this yet.',
    authors: ['Obscure Newcomer'],
    genreIds: [horror!.id],
  });
  const published = (
    await admin.agent
      .post('/api/books')
      .send(bookInput({ title: 'A Wizard of Earthsea', genreIds: [fantasy!.id] }))
      .expect(201)
  ).body as Book;
  const submitted = (await submitter.agent.post('/api/books').send(input).expect(201)).body as Book;

  return {
    submitter,
    reader,
    volunteer,
    admin,
    published,
    submitted,
    input,
    fantasy: fantasy!,
    horror: horror!,
  };
}

const approve = (agent: Agent, id: string) => agent.post(`/api/books/${id}/approve`);
const reject = (agent: Agent, id: string, body?: object) =>
  agent.post(`/api/books/${id}/reject`).send(body);

describe('submitting a book', () => {
  it('holds a user’s new book as pending and publishes a moderator’s at once', async () => {
    const { submitter, volunteer, admin, published, submitted, fantasy } = await library();

    expect(submitted.status).toBe('PENDING');
    expect(submitted.rejectionReason).toBeNull();
    const row = await prisma.book.findUniqueOrThrow({ where: { id: submitted.id } });
    expect(row).toMatchObject({ reviewedById: null, reviewedAt: null });
    expect(row.createdById).toBe(submitter.user.id);

    // The admin's book needed no second pair of eyes.
    expect(published.status).toBe('APPROVED');
    const adminRow = await prisma.book.findUniqueOrThrow({ where: { id: published.id } });
    expect(adminRow.reviewedById).toBe(admin.user.id);
    expect(adminRow.reviewedAt).toBeInstanceOf(Date);

    const byVolunteer = await volunteer.agent
      .post('/api/books')
      .send(bookInput({ title: 'The Tombs of Atuan', genreIds: [fantasy.id] }))
      .expect(201);
    expect(byVolunteer.body.status).toBe('APPROVED');
    await request(app).get(`/api/books/${byVolunteer.body.id}`).expect(200);
  });

  it('does not let a request choose its own status', async () => {
    const { submitter, input } = await library();

    const response = await submitter.agent
      .post('/api/books')
      .send({ ...input, status: 'APPROVED' });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      path: 'status',
      message: 'Unknown field',
    });
  });

  it('still registers everyone as an ordinary user', async () => {
    const account = {
      email: 'new@example.com',
      password: 'correct-horse-battery',
      firstName: 'New',
    };

    const chosen = await request(app)
      .post('/api/auth/register')
      .send({ ...account, role: 'VOLUNTEER' });
    expect(chosen.status).toBe(400);
    expect(chosen.body.error.details).toContainEqual({ path: 'role', message: 'Unknown field' });
    expect(await prisma.user.count()).toBe(0);

    const plain = await request(app).post('/api/auth/register').send(account).expect(201);
    expect(plain.body.user.role).toBe('USER');
  });
});

describe('who can see a book that is not approved', () => {
  it('hides it from guests and other users on every read path', async () => {
    const { reader, submitted, horror } = await library();
    const viewers: [string, Agent | ReturnType<typeof request>][] = [
      ['a guest', request(app)],
      ['another user', reader.agent],
    ];

    for (const [who, viewer] of viewers) {
      // Detail: the same answer as for an id that does not exist.
      const detail = await viewer.get(`/api/books/${submitted.id}`);
      const missing = await viewer.get(`/api/books/${MISSING_ID}`);
      expect(detail.status, who).toBe(404);
      expect(detail.body, who).toEqual(missing.body);

      // The list and its total.
      const all = await viewer.get('/api/books');
      expect(titles(all.body), who).toEqual(['A Wizard of Earthsea']);
      expect(all.body.total, who).toBe(1);

      // Search by title, by description and by author name.
      for (const q of ['unreviewed', 'manuscript', 'checked', 'newcomer', 'obsc']) {
        const found = await viewer.get('/api/books').query({ q });
        expect(found.body.total, `${who} searching "${q}"`).toBe(0);
      }

      // Every filter and every sort.
      const author = await prisma.author.findFirstOrThrow({ where: { name: 'Obscure Newcomer' } });
      for (const query of [
        { genres: horror.slug },
        { authorId: author.id },
        { yearFrom: 1900, yearTo: 2000 },
        { sort: 'title' },
        { sort: 'year' },
        { sort: 'newest' },
        { sort: 'relevance' },
      ]) {
        const filtered = await viewer.get('/api/books').query(query).expect(200);
        expect(titles(filtered.body), `${who} with ${JSON.stringify(query)}`).not.toContain(
          'The Unreviewed Manuscript',
        );
      }

      // Genre counts and author suggestions.
      const genres = await viewer.get('/api/genres');
      expect(
        genres.body.items.map((genre: { slug: string; bookCount: number }) => [
          genre.slug,
          genre.bookCount,
        ]),
        who,
      ).toEqual([
        ['fantasy', 1],
        ['horror', 0],
      ]);
      const authors = await viewer.get('/api/authors').query({ q: 'newcomer' });
      expect(authors.body.items, who).toEqual([]);
    }
  });

  it('answers 404, never 403, when another user tries to act on it', async () => {
    const { reader, submitted, input } = await library();
    const url = `/api/books/${submitted.id}`;

    for (const response of [
      await reader.agent.put(url).send({ ...input, title: 'Hijacked' }),
      await reader.agent.delete(url),
      await reader.agent.put(`${url}/favourite`),
      await reader.agent.delete(`${url}/favourite`),
    ]) {
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }

    expect(await prisma.favourite.count()).toBe(0);
    const row = await prisma.book.findUniqueOrThrow({ where: { id: submitted.id } });
    expect(row.title).toBe(input.title);
  });

  it('keeps it out of favourites lists once it stops being visible', async () => {
    const { reader, volunteer, published } = await library();
    await reader.agent.put(`/api/books/${published.id}/favourite`).expect(200);

    // A moderator takes the book out of the catalogue after all.
    await reject(volunteer.agent, published.id).expect(200);

    const favourites = await reader.agent.get('/api/books').query({ favourites: 'true' });
    expect(favourites.body.total).toBe(0);
    expect(favourites.body.items).toEqual([]);
    await reader.agent.get(`/api/books/${published.id}`).expect(404);
  });

  it('shows the submitter their own book on its page and under mine=true, not in the public list', async () => {
    const { submitter, submitted } = await library();

    const detail = await submitter.agent.get(`/api/books/${submitted.id}`).expect(200);
    expect(detail.body.status).toBe('PENDING');
    expect(detail.body.permissions).toEqual({ canEdit: true, canDelete: true, canReview: false });

    const mine = await submitter.agent.get('/api/books').query({ mine: 'true' });
    expect(titles(mine.body)).toEqual(['The Unreviewed Manuscript']);
    expect(mine.body.total).toBe(1);

    // The public catalogue is the same for everyone, including the submitter.
    const all = await submitter.agent.get('/api/books');
    expect(titles(all.body)).toEqual(['A Wizard of Earthsea']);
    const searched = await submitter.agent.get('/api/books').query({ q: 'manuscript' });
    expect(searched.body.total).toBe(0);

    // They may favourite their own submission, and are suggested its author.
    await submitter.agent.put(`/api/books/${submitted.id}/favourite`).expect(200);
    const authors = await submitter.agent.get('/api/authors').query({ q: 'newcomer' });
    expect(authors.body.items).toHaveLength(1);
  });

  it('lets the submitter narrow mine=true by status', async () => {
    const { submitter, volunteer, submitted, input } = await library();
    const second = await submitter.agent
      .post('/api/books')
      .send({ ...input, title: 'Another Attempt' })
      .expect(201);
    await reject(volunteer.agent, second.body.id).expect(200);

    const mine = (status: string) =>
      submitter.agent.get('/api/books').query({ mine: 'true', status }).expect(200);

    expect(titles((await mine('pending')).body)).toEqual([submitted.title]);
    expect(titles((await mine('rejected')).body)).toEqual(['Another Attempt']);
    expect((await mine('approved')).body.total).toBe(0);
  });

  it('shows moderators every book by id, and the queue through the status parameter', async () => {
    const { volunteer, admin, submitted, input, submitter } = await library();
    const turnedDown = await submitter.agent
      .post('/api/books')
      .send({ ...input, title: 'Turned Down' })
      .expect(201);
    await reject(admin.agent, turnedDown.body.id).expect(200);

    for (const moderator of [volunteer, admin]) {
      const detail = await moderator.agent.get(`/api/books/${submitted.id}`).expect(200);
      expect(detail.body.status).toBe('PENDING');
      expect(detail.body.permissions.canReview).toBe(true);

      const queue = await moderator.agent.get('/api/books').query({ status: 'pending' });
      expect(titles(queue.body)).toEqual(['The Unreviewed Manuscript']);
      expect(queue.body.total).toBe(1);

      const rejected = await moderator.agent.get('/api/books').query({ status: 'REJECTED' });
      expect(titles(rejected.body)).toEqual(['Turned Down']);

      // The queue combines with search and the other filters.
      const searched = await moderator.agent
        .get('/api/books')
        .query({ status: 'pending', q: 'manuscript' });
      expect(searched.body.total).toBe(1);
      const none = await moderator.agent
        .get('/api/books')
        .query({ status: 'pending', q: 'wizard' });
      expect(none.body.total).toBe(0);

      // Without the parameter a moderator browses the same catalogue as anyone.
      const all = await moderator.agent.get('/api/books');
      expect(titles(all.body)).toEqual(['A Wizard of Earthsea']);
      expect(all.body.total).toBe(1);
    }
  });

  it('refuses the status parameter to guests and ordinary users, and rejects unknown values', async () => {
    const { submitter, volunteer } = await library();

    for (const status of ['pending', 'approved', 'rejected']) {
      const guest = await request(app).get('/api/books').query({ status });
      expect(guest.status).toBe(401);
      expect(guest.body.error.code).toBe('UNAUTHENTICATED');

      const user = await submitter.agent.get('/api/books').query({ status });
      expect(user.status).toBe(403);
      expect(user.body.error.code).toBe('FORBIDDEN');
    }

    await request(app).get('/api/books').query({ mine: 'true', status: 'pending' }).expect(401);
    await volunteer.agent.get('/api/books').query({ status: 'published' }).expect(400);
  });
});

describe('approving and rejecting', () => {
  it.each(['VOLUNTEER', 'ADMIN'] as const)('lets a %s approve a book', async (role) => {
    const lib = await library();
    const moderator = role === 'VOLUNTEER' ? lib.volunteer : lib.admin;

    const response = await approve(moderator.agent, lib.submitted.id).expect(200);

    expect(response.body).toMatchObject({
      id: lib.submitted.id,
      status: 'APPROVED',
      rejectionReason: null,
    });
    const row = await prisma.book.findUniqueOrThrow({ where: { id: lib.submitted.id } });
    expect(row.reviewedById).toBe(moderator.user.id);
    expect(row.reviewedAt).toBeInstanceOf(Date);

    // Now it is public: detail, list, search, genre count, author suggestions.
    const guest = request(app);
    await guest.get(`/api/books/${lib.submitted.id}`).expect(200);
    expect((await guest.get('/api/books')).body.total).toBe(2);
    expect((await guest.get('/api/books').query({ q: 'newcomer' })).body.total).toBe(1);
    const genres = await guest.get('/api/genres');
    expect(genres.body.items.find((genre: { slug: string }) => genre.slug === 'horror')).toEqual(
      expect.objectContaining({ bookCount: 1 }),
    );
    expect((await guest.get('/api/authors').query({ q: 'newcomer' })).body.items).toHaveLength(1);
  });

  it.each(['VOLUNTEER', 'ADMIN'] as const)(
    'lets a %s reject a book with a reason only the submitter and moderators see',
    async (role) => {
      const lib = await library();
      const moderator = role === 'VOLUNTEER' ? lib.volunteer : lib.admin;

      const response = await reject(moderator.agent, lib.submitted.id, {
        reason: '  The description is copied from the publisher.  ',
      }).expect(200);

      expect(response.body).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'The description is copied from the publisher.',
      });
      const row = await prisma.book.findUniqueOrThrow({ where: { id: lib.submitted.id } });
      expect(row.reviewedById).toBe(moderator.user.id);

      const url = `/api/books/${lib.submitted.id}`;
      const asSubmitter = await lib.submitter.agent.get(url).expect(200);
      expect(asSubmitter.body.rejectionReason).toBe(
        'The description is copied from the publisher.',
      );
      await lib.reader.agent.get(url).expect(404);
      await request(app).get(url).expect(404);
    },
  );

  it('accepts a rejection without a reason, and validates one that is given', async () => {
    const { volunteer, submitted } = await library();

    const noBody = await reject(volunteer.agent, submitted.id).expect(200);
    expect(noBody.body.rejectionReason).toBeNull();
    const blank = await reject(volunteer.agent, submitted.id, { reason: '   ' }).expect(200);
    expect(blank.body.rejectionReason).toBeNull();

    const tooLong = await reject(volunteer.agent, submitted.id, { reason: 'x'.repeat(501) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.details[0].path).toBe('reason');
    const unknown = await reject(volunteer.agent, submitted.id, { reason: 'ok', notify: true });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details).toContainEqual({ path: 'notify', message: 'Unknown field' });
    await reject(volunteer.agent, submitted.id, { reason: 'x'.repeat(500) }).expect(200);
  });

  it('never shows the reason of a rejected-then-approved book to the public', async () => {
    const { volunteer, submitted } = await library();
    await reject(volunteer.agent, submitted.id, { reason: 'Not yet.' }).expect(200);

    const approved = await approve(volunteer.agent, submitted.id).expect(200);

    expect(approved.body.rejectionReason).toBeNull();
    const row = await prisma.book.findUniqueOrThrow({ where: { id: submitted.id } });
    expect(row.rejectionReason).toBeNull();
    const asGuest = await request(app).get(`/api/books/${submitted.id}`).expect(200);
    expect(asGuest.body.rejectionReason).toBeNull();
  });

  it('gives the same result when a decision is repeated, and lets it be reversed', async () => {
    const { volunteer, admin, submitted } = await library();

    await approve(volunteer.agent, submitted.id).expect(200);
    const again = await approve(admin.agent, submitted.id).expect(200);
    expect(again.body.status).toBe('APPROVED');

    await reject(admin.agent, submitted.id, { reason: 'On reflection, no.' }).expect(200);
    const rejectedAgain = await reject(admin.agent, submitted.id, {
      reason: 'On reflection, no.',
    }).expect(200);
    expect(rejectedAgain.body).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'On reflection, no.',
    });
  });

  it('refuses guests and ordinary users, including the submitter, and changes nothing', async () => {
    const { submitter, reader, submitted } = await library();
    const paths = [`/api/books/${submitted.id}/approve`, `/api/books/${submitted.id}/reject`];

    for (const path of paths) {
      const guest = await request(app).post(path).send({});
      expect(guest.status).toBe(401);
      expect(guest.body.error.code).toBe('UNAUTHENTICATED');

      for (const user of [submitter, reader]) {
        const response = await user.agent.post(path).send({});
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('FORBIDDEN');
      }
    }
    // The refusal is the same for an id that does not exist, so it reveals nothing.
    await reader.agent.post(`/api/books/${MISSING_ID}/approve`).expect(403);

    const row = await prisma.book.findUniqueOrThrow({ where: { id: submitted.id } });
    expect(row).toMatchObject({ status: 'PENDING', reviewedById: null, reviewedAt: null });
  });

  it('answers 404 to a moderator for a missing or malformed id', async () => {
    const { volunteer } = await library();

    await approve(volunteer.agent, MISSING_ID).expect(404);
    await reject(volunteer.agent, MISSING_ID).expect(404);
    await approve(volunteer.agent, 'not-a-uuid').expect(404);
  });

  it('lets someone promoted to volunteer approve a book they submitted earlier', async () => {
    const { submitter, submitted } = await library();
    await prisma.user.update({ where: { id: submitter.user.id }, data: { role: 'VOLUNTEER' } });

    const response = await approve(submitter.agent, submitted.id).expect(200);

    expect(response.body.status).toBe('APPROVED');
  });

  it('keeps the book when the account that reviewed it is deleted', async () => {
    const { volunteer, submitted } = await library();
    await approve(volunteer.agent, submitted.id).expect(200);

    await prisma.user.delete({ where: { id: volunteer.user.id } });

    const row = await prisma.book.findUniqueOrThrow({ where: { id: submitted.id } });
    expect(row).toMatchObject({ status: 'APPROVED', reviewedById: null });
  });
});

describe('editing and deleting under review', () => {
  it('lets the submitter edit a pending book, which stays pending', async () => {
    const { submitter, submitted, input } = await library();

    const updated = await submitter.agent
      .put(`/api/books/${submitted.id}`)
      .send({ ...input, title: 'The Revised Manuscript' })
      .expect(200);

    expect(updated.body).toMatchObject({ title: 'The Revised Manuscript', status: 'PENDING' });
  });

  it('sends a rejected book back to the queue when its submitter edits it', async () => {
    const { submitter, volunteer, submitted, input } = await library();
    const url = `/api/books/${submitted.id}`;
    await reject(volunteer.agent, submitted.id, { reason: 'Please add the year.' }).expect(200);

    const rejected = await submitter.agent.get(url).expect(200);
    expect(rejected.body.permissions).toEqual({ canEdit: true, canDelete: true, canReview: false });

    const resubmitted = await submitter.agent
      .put(url)
      .send({ ...input, publishedYear: 2020 })
      .expect(200);

    expect(resubmitted.body).toMatchObject({
      status: 'PENDING',
      rejectionReason: null,
      publishedYear: 2020,
    });
    const row = await prisma.book.findUniqueOrThrow({ where: { id: submitted.id } });
    expect(row).toMatchObject({ reviewedById: null, reviewedAt: null, rejectionReason: null });
    const queue = await volunteer.agent.get('/api/books').query({ status: 'pending' });
    expect(titles(queue.body)).toEqual([submitted.title]);
  });

  it('stops the submitter changing or deleting a book once it is approved', async () => {
    const { submitter, volunteer, submitted, input } = await library();
    const url = `/api/books/${submitted.id}`;
    await approve(volunteer.agent, submitted.id).expect(200);

    const seen = await submitter.agent.get(url).expect(200);
    expect(seen.body.permissions).toEqual({ canEdit: false, canDelete: false, canReview: false });

    const update = await submitter.agent.put(url).send({ ...input, title: 'Something Else' });
    expect(update.status).toBe(403);
    expect(update.body.error).toEqual({
      code: 'FORBIDDEN',
      message: 'This book has been approved and can no longer be changed by its submitter.',
    });
    const removal = await submitter.agent.delete(url);
    expect(removal.status).toBe(403);
    expect(removal.body.error.code).toBe('FORBIDDEN');

    const unchanged = await request(app).get(url).expect(200);
    expect(unchanged.body.title).toBe(input.title);
  });

  it('lets the submitter withdraw a pending or a rejected book', async () => {
    const { submitter, volunteer, submitted, input } = await library();
    const second = await submitter.agent
      .post('/api/books')
      .send({ ...input, title: 'Another Attempt' })
      .expect(201);
    await reject(volunteer.agent, second.body.id).expect(200);

    await submitter.agent.delete(`/api/books/${submitted.id}`).expect(204);
    await submitter.agent.delete(`/api/books/${second.body.id}`).expect(204);

    expect(await prisma.book.count()).toBe(1);
  });

  it('lets a volunteer edit any book without changing its status, but not delete it', async () => {
    const { volunteer, submitter, admin, published, submitted, input } = await library();
    await reject(admin.agent, submitted.id, { reason: 'Typo in the title.' }).expect(200);
    const statusOf = async (id: string) =>
      (await prisma.book.findUniqueOrThrow({ where: { id } })).status;

    for (const [book, status] of [
      [published, 'APPROVED'],
      [submitted, 'REJECTED'],
    ] as const) {
      const url = `/api/books/${book.id}`;
      const seen = await volunteer.agent.get(url).expect(200);
      expect(seen.body.permissions).toEqual({ canEdit: true, canDelete: false, canReview: true });

      const updated = await volunteer.agent
        .put(url)
        .send({ ...input, title: `${book.title} (corrected)` })
        .expect(200);
      expect(updated.body.status).toBe(status);
      expect(updated.body.createdBy.id).toBe(book.createdBy.id);
      expect(await statusOf(book.id)).toBe(status);

      const removal = await volunteer.agent.delete(url);
      expect(removal.status).toBe(403);
      expect(removal.body.error.code).toBe('FORBIDDEN');
    }

    // A moderator's fix does not resubmit the book or discard the feedback.
    const asSubmitter = await submitter.agent.get(`/api/books/${submitted.id}`);
    expect(asSubmitter.body.rejectionReason).toBe('Typo in the title.');
    expect(await prisma.book.count()).toBe(2);
  });

  it('lets a volunteer delete a book they added themselves', async () => {
    const { volunteer, fantasy } = await library();
    const own = await volunteer.agent
      .post('/api/books')
      .send(bookInput({ title: 'Added By Mistake', genreIds: [fantasy.id] }))
      .expect(201);

    expect(own.body.permissions).toEqual({ canEdit: true, canDelete: true, canReview: true });
    await volunteer.agent.delete(`/api/books/${own.body.id}`).expect(204);
  });

  it('lets an admin edit and delete any book in any status', async () => {
    const { admin, submitter, volunteer, submitted, input } = await library();
    const approved = await submitter.agent
      .post('/api/books')
      .send({ ...input, title: 'Approved One' })
      .expect(201);
    await approve(volunteer.agent, approved.body.id).expect(200);

    for (const id of [submitted.id, approved.body.id]) {
      const url = `/api/books/${id}`;
      const seen = await admin.agent.get(url).expect(200);
      expect(seen.body.permissions).toEqual({ canEdit: true, canDelete: true, canReview: true });
      await admin.agent
        .put(url)
        .send({ ...input, title: 'Edited by admin' })
        .expect(200);
      await admin.agent.delete(url).expect(204);
    }
    expect(await prisma.book.count()).toBe(1);
  });
});
