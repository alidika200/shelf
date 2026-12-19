import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { seedDatabase } from '../src/seed/seed.js';
import { app, resetDatabase } from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

// Each test loads the whole library, some of them twice, which can pass the
// default five seconds on a busy machine. A test that times out also leaves its
// seed running into the next one, so the limit is generous on purpose.
describe('seedDatabase', { timeout: 30_000 }, () => {
  it('loads at least 200 complete books and the starter accounts', async () => {
    const result = await seedDatabase();

    expect(result.seeded).toBe(true);
    expect(await prisma.book.count()).toBeGreaterThanOrEqual(200);

    // Every book is searchable and browsable: it has an author and a genre.
    expect(await prisma.book.count({ where: { authors: { none: {} } } })).toBe(0);
    expect(await prisma.book.count({ where: { genres: { none: {} } } })).toBe(0);
    expect(await prisma.book.count({ where: { authorNames: '' } })).toBe(0);

    const users = await prisma.user.findMany({ orderBy: { email: 'asc' } });
    expect(users.map((user) => [user.email, user.role])).toEqual([
      ['admin@example.com', 'ADMIN'],
      ['demo@example.com', 'USER'],
      ['volunteer@example.com', 'VOLUNTEER'],
    ]);
  });

  it('approves the library except three of the demo user’s books, which wait in the review queue', async () => {
    await seedDatabase();

    const pending = await prisma.book.findMany({
      where: { status: { not: 'APPROVED' } },
      include: { createdBy: true },
    });
    expect(pending.map((book) => [book.status, book.createdBy.email])).toEqual([
      ['PENDING', 'demo@example.com'],
      ['PENDING', 'demo@example.com'],
      ['PENDING', 'demo@example.com'],
    ]);

    // The volunteer can sign in and finds them; a guest sees none of them.
    const volunteer = request.agent(app);
    await volunteer
      .post('/api/auth/login')
      .send({ email: 'volunteer@example.com', password: 'test-volunteer-password' })
      .expect(200);
    const queue = await volunteer.get('/api/books').query({ status: 'pending' }).expect(200);
    expect(queue.body.total).toBe(3);

    const publicList = await request(app).get('/api/books').query({ limit: 1 });
    expect(publicList.body.total).toBe((await prisma.book.count()) - 3);
  });

  it('picks the same books to leave pending on every fresh install', async () => {
    const pendingTitles = () =>
      prisma.book
        .findMany({ where: { status: 'PENDING' }, orderBy: { title: 'asc' } })
        .then((books) => books.map((book) => book.title));

    await seedDatabase();
    const first = await pendingTitles();
    await resetDatabase();
    await seedDatabase();

    expect(await pendingTitles()).toEqual(first);
  });

  it('gives the demo user some books of their own, so ownership rules can be seen at once', async () => {
    await seedDatabase();
    const agent = request.agent(app);
    await agent
      .post('/api/auth/login')
      .send({ email: 'demo@example.com', password: 'test-demo-password' })
      .expect(200);

    const mine = await agent.get('/api/books').query({ mine: 'true', limit: 1 });
    const all = await agent.get('/api/books').query({ limit: 1 });

    expect(mine.body.total).toBeGreaterThanOrEqual(10);
    expect(mine.body.total).toBeLessThan(all.body.total / 2);
  });

  it('changes nothing when books already exist, so redeploys keep user edits', async () => {
    await seedDatabase();
    const victim = await prisma.book.findFirstOrThrow();
    await prisma.book.delete({ where: { id: victim.id } });
    const countAfterDelete = await prisma.book.count();

    const second = await seedDatabase();

    expect(second.seeded).toBe(false);
    expect(await prisma.book.count()).toBe(countAfterDelete);
    expect(await prisma.user.count()).toBe(3);
  });

  it('adds a missing starter account to a library that already has books', async () => {
    // A deployment seeded before the volunteer account existed.
    await seedDatabase();
    await prisma.user.delete({ where: { email: 'volunteer@example.com' } });
    const books = await prisma.book.count();

    const second = await seedDatabase();

    expect(second.seeded).toBe(false);
    expect(await prisma.book.count()).toBe(books);
    const volunteer = await prisma.user.findUniqueOrThrow({
      where: { email: 'volunteer@example.com' },
    });
    expect(volunteer.role).toBe('VOLUNTEER');
  });

  it('never resets the password or the role of an account that already exists', async () => {
    await seedDatabase();
    // Changed on purpose since the first seed.
    const changed = await prisma.user.update({
      where: { email: 'demo@example.com' },
      data: { role: 'VOLUNTEER', passwordHash: 'changed-by-hand', name: 'Renamed' },
    });

    await seedDatabase();

    const after = await prisma.user.findUniqueOrThrow({ where: { email: 'demo@example.com' } });
    expect(after).toEqual(changed);
  });

  describe('without a volunteer password', () => {
    const configured = process.env.SEED_VOLUNTEER_PASSWORD;
    beforeEach(() => {
      delete process.env.SEED_VOLUNTEER_PASSWORD;
    });
    afterEach(() => {
      process.env.SEED_VOLUNTEER_PASSWORD = configured;
    });

    it('seeds a fresh library without the volunteer account', async () => {
      const result = await seedDatabase();

      expect(result.seeded).toBe(true);
      const users = await prisma.user.findMany({ orderBy: { email: 'asc' } });
      expect(users.map((user) => user.email)).toEqual(['admin@example.com', 'demo@example.com']);
    });

    it('leaves an already seeded library as it is, and treats an empty value as unset', async () => {
      await seedDatabase();
      process.env.SEED_VOLUNTEER_PASSWORD = '';

      const second = await seedDatabase();

      expect(second.seeded).toBe(false);
      expect(await prisma.user.count()).toBe(2);
    });
  });

  it('refuses a first seed without the admin and demo passwords, before writing anything', async () => {
    const configured = process.env.SEED_ADMIN_PASSWORD;
    delete process.env.SEED_ADMIN_PASSWORD;
    try {
      await expect(seedDatabase()).rejects.toThrow(/SEED_ADMIN_PASSWORD/);
    } finally {
      process.env.SEED_ADMIN_PASSWORD = configured;
    }

    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.book.count()).toBe(0);
  });
});
