import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { app, createUser, PASSWORD, resetDatabase, signedInAgent } from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

const newUser = { email: 'Reader@Example.com', password: PASSWORD, firstName: 'June' };

function sessionCookie(response: request.Response): string {
  const cookies = response.get('Set-Cookie') ?? [];
  return cookies.find((cookie) => cookie.startsWith('session=')) ?? '';
}

describe('POST /api/auth/register', () => {
  it('creates a USER, signs them in and never returns the password hash', async () => {
    const agent = request.agent(app);
    const response = await agent
      .post('/api/auth/register')
      .send({ ...newUser, lastName: ' Reader ' });

    expect(response.status).toBe(201);
    expect(response.body.user).toEqual({
      id: expect.any(String),
      email: 'reader@example.com', // stored lower-case
      name: 'June Reader',
      role: 'USER',
    });
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: response.body.user.id },
      select: { firstName: true, lastName: true },
    });
    expect(stored).toEqual({ firstName: 'June', lastName: 'Reader' });

    const me = await agent.get('/api/auth/me');
    expect(me.body.user).toEqual(response.body.user);
  });

  it.each([undefined, '', '   '])('uses the first name alone for lastName %j', async (lastName) => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ ...newUser, lastName })
      .expect(201);
    expect(response.body.user.name).toBe('June');
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: response.body.user.id },
      select: { firstName: true, lastName: true, name: true },
    });
    expect(stored).toEqual({ firstName: 'June', lastName: null, name: 'June' });
  });

  it('requires a first name even when a last name is supplied', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ ...newUser, firstName: undefined, lastName: 'Reader' })
      .expect(400);
    expect(response.body.error.details).toEqual([expect.objectContaining({ path: 'firstName' })]);
    expect(await prisma.user.count()).toBe(0);
  });

  it('sets a cookie that scripts cannot read and other sites cannot send', async () => {
    const response = await request(app).post('/api/auth/register').send(newUser);

    const cookie = sessionCookie(response);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(response.get('Cache-Control')).toBe('private, no-store');
  });

  it('stores only a hash of the session token', async () => {
    const response = await request(app).post('/api/auth/register').send(newUser);
    const token = sessionCookie(response).split(';')[0]!.split('=')[1]!;

    const sessions = await prisma.session.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.tokenHash).not.toBe(token);
    expect(sessions[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a request that tries to choose its own role', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ ...newUser, role: 'ADMIN' });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({ path: 'role', message: 'Unknown field' });
    expect(await prisma.user.count()).toBe(0);
  });

  it('rejects an email that is already registered, whatever its case', async () => {
    await createUser('reader@example.com');
    const response = await request(app).post('/api/auth/register').send(newUser);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('reports each invalid field by name', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ email: 'not-an-email', password: 'short', firstName: ' ', lastName: '123' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    const paths = response.body.error.details.map((detail: { path: string }) => detail.path);
    expect(paths).toEqual(expect.arrayContaining(['email', 'password', 'firstName', 'lastName']));
  });

  it('rejects a password longer than 72 bytes even when it is under 72 characters', async () => {
    // 20 emoji are 20 characters to a user but 80 bytes to bcrypt.
    const response = await request(app)
      .post('/api/auth/register')
      .send({ ...newUser, password: '🔒'.repeat(20) });

    expect(response.status).toBe(400);
    expect(response.body.error.details[0].path).toBe('password');
  });
});

describe('POST /api/auth/login', () => {
  it('signs in with the right password', async () => {
    await createUser('reader@example.com');
    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'reader@example.com', password: PASSWORD });

    expect(response.status).toBe(200);
    expect(sessionCookie(response)).not.toBe('');
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    await createUser('reader@example.com');
    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: 'reader@example.com', password: 'wrong-password' });
    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: PASSWORD });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('replaces the previous session instead of adding a second one', async () => {
    const { agent } = await signedInAgent('reader@example.com');
    await agent
      .post('/api/auth/login')
      .send({ email: 'reader@example.com', password: PASSWORD })
      .expect(200);

    expect(await prisma.session.count()).toBe(1);
  });
});

describe('GET /api/auth/me', () => {
  it('returns null for a guest without treating it as an error', async () => {
    const response = await request(app).get('/api/auth/me');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ user: null });
  });

  it('treats an expired session as signed out and deletes it', async () => {
    const { agent } = await signedInAgent('reader@example.com');
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    const response = await agent.get('/api/auth/me');

    expect(response.body).toEqual({ user: null });
    expect(await prisma.session.count()).toBe(0);
  });

  it('ignores a session cookie the server never issued', async () => {
    const response = await request(app).get('/api/auth/me').set('Cookie', 'session=made-up-token');

    expect(response.body).toEqual({ user: null });
  });
});

describe('POST /api/auth/logout', () => {
  it('ends the session on the server, so a copied cookie stops working', async () => {
    await createUser('reader@example.com');
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'reader@example.com', password: PASSWORD });
    const stolenCookie = sessionCookie(login).split(';')[0]!;

    await request(app).post('/api/auth/logout').set('Cookie', stolenCookie).expect(204);

    const me = await request(app).get('/api/auth/me').set('Cookie', stolenCookie);
    expect(me.body).toEqual({ user: null });
    expect(await prisma.session.count()).toBe(0);
  });

  it('succeeds when nobody is signed in', async () => {
    await request(app).post('/api/auth/logout').expect(204);
  });
});

describe('cross-site request protection', () => {
  it('refuses a state-changing request from another origin', async () => {
    const { agent } = await signedInAgent('reader@example.com');
    const response = await agent.post('/api/auth/logout').set('Origin', 'https://evil.example');

    expect(response.status).toBe(403);
    expect(await prisma.session.count()).toBe(1); // still signed in
  });

  it('accepts the configured web origin', async () => {
    const { agent } = await signedInAgent('reader@example.com');
    await agent.post('/api/auth/logout').set('Origin', 'http://localhost:5173').expect(204);
  });
});
