import type { ManagedUser } from '@book-library/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { app, createUser, resetDatabase, signedInAgent } from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

const emails = (response: request.Response) =>
  response.body.items.map((user: ManagedUser) => user.email);

describe('GET /api/users', () => {
  it('lists users for an admin without exposing password hashes', async () => {
    const { agent } = await signedInAgent('admin@example.com', 'ADMIN');
    await createUser('zoe@example.com');

    const response = await agent.get('/api/users').expect(200);

    expect(response.body).toMatchObject({ total: 2, nextCursor: null });
    expect(response.body.items).toEqual([
      expect.objectContaining({ email: 'admin@example.com', role: 'ADMIN', canChangeRole: false }),
      {
        id: expect.any(String),
        email: 'zoe@example.com',
        name: 'zoe',
        role: 'USER',
        createdAt: expect.any(String),
        canChangeRole: true,
      },
    ]);
  });

  it('searches by name or email, filters by role and pages', async () => {
    const { agent } = await signedInAgent('admin@example.com', 'ADMIN');
    await createUser('ann@example.com');
    await createUser('ben@library.org', 'VOLUNTEER');

    expect(emails(await agent.get('/api/users').query({ q: 'ANN' }))).toEqual(['ann@example.com']);
    expect(emails(await agent.get('/api/users').query({ q: 'library.org' }))).toEqual([
      'ben@library.org',
    ]);
    expect(emails(await agent.get('/api/users').query({ role: 'volunteer' }))).toEqual([
      'ben@library.org',
    ]);

    const first = await agent.get('/api/users').query({ limit: 2 });
    const second = await agent.get('/api/users').query({ limit: 2, cursor: first.body.nextCursor });
    expect([...emails(first), ...emails(second)]).toEqual([
      'admin@example.com',
      'ann@example.com',
      'ben@library.org',
    ]);
  });

  it('is closed to guests, users and volunteers', async () => {
    const user = await signedInAgent('user@example.com');
    const volunteer = await signedInAgent('volunteer@example.com', 'VOLUNTEER');

    await request(app).get('/api/users').expect(401);
    await user.agent.get('/api/users').expect(403);
    await volunteer.agent.get('/api/users').expect(403);
  });
});

describe('PUT /api/users/:id/role', () => {
  it('promotes and demotes someone, effective on their next request', async () => {
    const admin = await signedInAgent('admin@example.com', 'ADMIN');
    const { agent, user } = await signedInAgent('reader@example.com');
    const queue = () => agent.get('/api/books').query({ status: 'pending' });
    await queue().expect(403);

    const promoted = await admin.agent
      .put(`/api/users/${user.id}/role`)
      .send({ role: 'VOLUNTEER' });
    expect(promoted.status).toBe(200);
    expect(promoted.body).toMatchObject({ id: user.id, role: 'VOLUNTEER' });
    await queue().expect(200); // same session, no new sign-in

    await admin.agent.put(`/api/users/${user.id}/role`).send({ role: 'USER' }).expect(200);
    await queue().expect(403);
  });

  it('cannot create an admin or change one, including yourself', async () => {
    const { agent, user: self } = await signedInAgent('admin@example.com', 'ADMIN');
    const otherAdmin = await createUser('other-admin@example.com', 'ADMIN');
    const reader = await createUser('reader@example.com');

    const promote = await agent.put(`/api/users/${reader.id}/role`).send({ role: 'ADMIN' });
    expect(promote.status).toBe(400);
    expect(promote.body.error.details[0].path).toBe('role');
    for (const id of [self.id, otherAdmin.id]) {
      await agent.put(`/api/users/${id}/role`).send({ role: 'USER' }).expect(403);
    }
    expect(await prisma.user.count({ where: { role: 'ADMIN' } })).toBe(2);
  });

  it('is closed to everyone but admins, and answers 404 for an unknown user', async () => {
    const admin = await signedInAgent('admin@example.com', 'ADMIN');
    const { agent, user } = await signedInAgent('volunteer@example.com', 'VOLUNTEER');
    const url = `/api/users/${user.id}/role`;

    await request(app).put(url).send({ role: 'VOLUNTEER' }).expect(401);
    await agent.put(url).send({ role: 'VOLUNTEER' }).expect(403);
    for (const id of ['3f2b6c1e-8a4d-4c2b-9f1e-2d3c4b5a6f70', 'not-a-uuid']) {
      await admin.agent.put(`/api/users/${id}/role`).send({ role: 'USER' }).expect(404);
    }
  });
});
