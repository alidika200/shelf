import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { seedDatabase } from '../src/seed/seed.js';
import { app, resetDatabase } from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

describe('seedDatabase', () => {
  it('loads at least 200 complete books and both starter accounts', async () => {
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
    ]);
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
    expect(await prisma.user.count()).toBe(2);
  });
});
