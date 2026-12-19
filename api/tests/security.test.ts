import type { Book, Review } from '@book-library/shared';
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
  rowCounts,
  signedInAgent,
} from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

const MISSING_ID = '3f2c1a9e-8b7d-4c6a-9e5f-1a2b3c4d5e6f';

const setCookies = (response: Response): string[] =>
  (response.headers['set-cookie'] as unknown as string[] | undefined) ?? [];

/** One book by `owner`, with a review by `ann` and a reply to it by `ben`. */
async function library() {
  const [fantasy] = await createGenres('Fantasy');
  const owner = await signedInAgent('owner@example.com');
  const ann = await signedInAgent('ann@example.com');
  const ben = await signedInAgent('ben@example.com');
  const admin = await signedInAgent('admin@example.com', 'ADMIN');
  const input = bookInput({ genreIds: [fantasy!.id] });
  const book = (await owner.agent.post('/api/books').send(input).expect(201)).body as Book;
  await approveAllBooks();
  const url = `/api/books/${book.id}`;
  const review = (await ann.agent.put(`${url}/reviews/mine`).send({ rating: 4, body: 'Good.' }))
    .body as Review;
  const repliesUrl = `${url}/reviews/${review.id}/replies`;
  const reply = (await ben.agent.post(repliesUrl).send({ body: 'Agreed.' }).expect(201)).body as {
    id: string;
  };
  return { owner, ann, ben, admin, book, url, input, review, reply, repliesUrl, fantasy: fantasy! };
}

describe('response headers', () => {
  /** One request for each kind of answer the API gives. */
  const samples: [string, () => PromiseLike<Response>, number][] = [
    ['a public list', () => request(app).get('/api/books'), 200],
    ['the session check', () => request(app).get('/api/auth/me'), 200],
    ['a write by a guest', () => request(app).post('/api/books').send({}), 401],
    [
      'a failed sign-in',
      () => request(app).post('/api/auth/login').send({ email: 'a@example.com', password: 'x' }),
      401,
    ],
    ['invalid query parameters', () => request(app).get('/api/books').query({ limit: 0 }), 400],
    [
      'a malformed JSON body',
      () => request(app).post('/api/auth/login').type('json').send('{'),
      400,
    ],
    [
      'a request from a foreign origin',
      () => request(app).post('/api/auth/logout').set('Origin', 'https://evil.example'),
      403,
    ],
    ['a missing book', () => request(app).get(`/api/books/${MISSING_ID}`), 404],
    ['an unknown route', () => request(app).get('/api/nope'), 404],
    ['signing out', () => request(app).post('/api/auth/logout'), 204],
  ];

  it.each(samples)('marks %s as private and not to be stored', async (_name, send, status) => {
    const response = await send();

    expect(response.status).toBe(status);
    expect(response.headers['cache-control']).toBe('private, no-store');
  });

  it.each(samples)('sends the hardening headers with %s', async (_name, send) => {
    const { headers } = await send();

    expect(headers['x-powered-by']).toBeUndefined();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['strict-transport-security']).toMatch(/max-age=\d{8,}/);
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['content-security-policy']).toContain("object-src 'none'");
  });

  it('sends the hardening headers with the health check and hides the framework there too', async () => {
    const { headers } = await request(app).get('/api/health');

    expect(headers['x-powered-by']).toBeUndefined();
    expect(headers['x-content-type-options']).toBe('nosniff');
  });

  it('grants no cross-origin access: there are no CORS headers, even when an Origin is sent', async () => {
    const read = await request(app).get('/api/books').set('Origin', 'https://evil.example');
    const preflight = await request(app)
      .options('/api/books')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');

    for (const { headers } of [read, preflight]) {
      expect(headers['access-control-allow-origin']).toBeUndefined();
      expect(headers['access-control-allow-credentials']).toBeUndefined();
    }
  });
});

describe('origin check on state-changing requests', () => {
  it('refuses every kind of write from a foreign origin, before anything is changed', async () => {
    const { ann, url, input, review, repliesUrl, reply } = await library();
    const before = await rowCounts();
    const evil = { Origin: 'https://evil.example' };

    const attempts = [
      ann.agent.post('/api/books').set(evil).send(input),
      ann.agent.put(url).set(evil).send(input),
      ann.agent.delete(url).set(evil),
      ann.agent.put(`${url}/favourite`).set(evil),
      ann.agent.delete(`${url}/favourite`).set(evil),
      ann.agent.put(`${url}/reviews/mine`).set(evil).send({ rating: 1 }),
      ann.agent.delete(`${url}/reviews/${review.id}`).set(evil),
      ann.agent.post(repliesUrl).set(evil).send({ body: 'Hi' }),
      ann.agent.delete(`${repliesUrl}/${reply.id}`).set(evil),
      request(app)
        .post('/api/auth/register')
        .set(evil)
        .send({ email: 'x@example.com', password: PASSWORD, firstName: 'X' }),
      request(app)
        .post('/api/auth/login')
        .set(evil)
        .send({ email: 'ann@example.com', password: PASSWORD }),
    ];

    for (const response of await Promise.all(attempts)) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
    }
    expect(await rowCounts()).toEqual(before);
  });

  it('compares the whole origin: another scheme, port or subdomain is foreign, and so is "null"', async () => {
    for (const origin of [
      'https://localhost:5173',
      'http://localhost:5174',
      'http://localhost',
      'http://evil.localhost:5173',
      'http://localhost:5173.evil.example',
      'null',
      '',
    ]) {
      const response = await request(app).post('/api/auth/logout').set('Origin', origin);

      expect(response.status, origin).toBe(403);
    }
  });

  it('does not apply to reads', async () => {
    await request(app).get('/api/books').set('Origin', 'https://evil.example').expect(200);
    await request(app).get('/api/auth/me').set('Origin', 'https://evil.example').expect(200);
  });
});

describe('sessions', () => {
  it('does not send the cookie again once the browser has it', async () => {
    const { agent } = await signedInAgent('reader@example.com');

    const me = await agent.get('/api/auth/me');

    expect(me.body.user.email).toBe('reader@example.com');
    expect(setCookies(me)).toEqual([]);
    expect(setCookies(await agent.get('/api/books'))).toEqual([]);
  });

  it('tells the browser to drop a cookie the server does not recognise', async () => {
    const response = await request(app).get('/api/books').set('Cookie', 'session=made-up-token');

    expect(response.status).toBe(200);
    const [cookie] = setCookies(response);
    expect(cookie).toMatch(/^session=;/);
    expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cookie).toMatch(/; Path=\/(;|$)/);
  });

  it('tells the browser to drop an expired cookie, and rejects a write made with it', async () => {
    const { agent } = await signedInAgent('reader@example.com');
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });

    const response = await agent.post('/api/books').send({});

    expect(response.status).toBe(401);
    expect(setCookies(response)[0]).toMatch(/^session=;/);
  });

  it('accepts a session until the moment it expires', async () => {
    const { agent } = await signedInAgent('reader@example.com');
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() + 60_000) } });

    expect((await agent.get('/api/auth/me')).body.user.email).toBe('reader@example.com');
  });

  it('treats a token that differs by one character as unknown', async () => {
    await createUser('reader@example.com');
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'reader@example.com', password: PASSWORD });
    const token = /^session=([^;]+)/.exec(setCookies(login)[0]!)![1]!;
    const tampered = (token.startsWith('A') ? 'B' : 'A') + token.slice(1);

    const genuine = await request(app).get('/api/auth/me').set('Cookie', `session=${token}`);
    const forged = await request(app).get('/api/auth/me').set('Cookie', `session=${tampered}`);
    // The stored value is a hash, so presenting the hash itself is useless.
    const stored = (await prisma.session.findFirstOrThrow()).tokenHash;
    const replayed = await request(app).get('/api/auth/me').set('Cookie', `session=${stored}`);

    expect(genuine.body.user.email).toBe('reader@example.com');
    expect(forged.body).toEqual({ user: null });
    expect(replayed.body).toEqual({ user: null });
  });

  it('finds the session among other cookies and ignores an empty one', async () => {
    await createUser('reader@example.com');
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'reader@example.com', password: PASSWORD });
    const pair = setCookies(login)[0]!.split(';')[0]!;

    const among = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `theme=dark; ${pair}; lang=en`);
    const empty = await request(app).get('/api/auth/me').set('Cookie', 'theme=dark; session=');

    expect(among.body.user.email).toBe('reader@example.com');
    expect(empty.body).toEqual({ user: null });
    expect(setCookies(empty)).toEqual([]);
  });

  it('invalidates the old token when the same browser signs in again', async () => {
    await createUser('reader@example.com');
    const agent = request.agent(app);
    const credentials = { email: 'reader@example.com', password: PASSWORD };
    const first = await agent.post('/api/auth/login').send(credentials).expect(200);
    const oldPair = setCookies(first)[0]!.split(';')[0]!;

    await agent.post('/api/auth/login').send(credentials).expect(200);

    const withOld = await request(app).get('/api/auth/me').set('Cookie', oldPair);
    expect(withOld.body).toEqual({ user: null });
    expect((await agent.get('/api/auth/me')).body.user.email).toBe('reader@example.com');
  });

  it('keeps the current session when a sign-in attempt from that browser fails', async () => {
    const { agent } = await signedInAgent('reader@example.com');

    await agent
      .post('/api/auth/login')
      .send({ email: 'reader@example.com', password: 'wrong-password' })
      .expect(401);

    expect((await agent.get('/api/auth/me')).body.user.email).toBe('reader@example.com');
    expect(await prisma.session.count()).toBe(1);
  });

  it('reads the role on every request, so a demoted admin loses the power at once', async () => {
    const { admin, url, input } = await library();
    await admin.agent.put(url).send(input).expect(200);

    await prisma.user.update({ where: { id: admin.user.id }, data: { role: 'USER' } });

    await admin.agent.put(url).send(input).expect(403);
    expect((await admin.agent.get('/api/auth/me')).body.user.role).toBe('USER');
    expect((await admin.agent.get(url)).body.permissions).toEqual({
      canEdit: false,
      canDelete: false,
      canReview: false,
    });
  });

  it('does not treat a password with surrounding spaces as the same password', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'reader@example.com', password: ' spaced-password ', firstName: 'Reader' })
      .expect(201);
    const login = (password: string) =>
      request(app).post('/api/auth/login').send({ email: 'reader@example.com', password });

    await login('spaced-password').expect(401);
    await login(' spaced-password ').expect(200);
  });

  it('never includes the password hash in a session response', async () => {
    const { agent } = await signedInAgent('reader@example.com');
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'reader@example.com', password: PASSWORD });

    for (const response of [login, await agent.get('/api/auth/me')]) {
      expect(Object.keys(response.body.user).sort()).toEqual(['email', 'id', 'name', 'role']);
      expect(response.text).not.toMatch(/\$2[aby]\$/);
    }
  });
});

describe('hostile input', () => {
  const INJECTIONS = [
    "'; DROP TABLE books; --",
    "' OR '1'='1",
    '1; SELECT pg_sleep(10)',
    "\\'; TRUNCATE users CASCADE; --",
    '$1',
    '${1+1}',
    '%27%20OR%201=1',
    "x' UNION SELECT password_hash FROM users --",
  ];

  it('treats SQL in free-text query parameters as text to search for', async () => {
    await library();
    const before = await rowCounts();

    for (const text of INJECTIONS) {
      const books = await request(app).get('/api/books').query({ q: text });
      const byGenre = await request(app).get('/api/books').query({ genres: text });
      const authors = await request(app).get('/api/authors').query({ q: text });

      expect(books.status, text).toBe(200);
      expect(books.text, text).not.toContain('$2');
      expect(byGenre.status, text).toBe(200);
      expect(byGenre.body.items, text).toEqual([]);
      expect(authors.status, text).toBe(200);
      expect(authors.body.items, text).toEqual([]);
    }
    expect(await rowCounts()).toEqual(before);
  });

  it('rejects SQL in typed query parameters as invalid, naming the parameter', async () => {
    for (const name of [
      'authorId',
      'yearFrom',
      'yearTo',
      'limit',
      'sort',
      'mine',
      'favourites',
      'cursor',
    ]) {
      for (const text of INJECTIONS) {
        const response = await request(app)
          .get('/api/books')
          .query({ [name]: text });

        expect(response.status, `${name}=${text}`).toBe(400);
        expect(response.body.error.details[0].path, `${name}=${text}`).toBe(name);
      }
    }
  });

  it('answers 404 for SQL, traversal and oversized values in every path parameter', async () => {
    const { ann, url, review, reply } = await library();
    const before = await rowCounts();
    const ids = [
      ...INJECTIONS,
      '../../etc/passwd',
      '..%2F..%2Fetc%2Fpasswd',
      'undefined',
      'null',
      '0',
      `${MISSING_ID}x`,
      'a'.repeat(5000),
    ];

    for (const id of ids.map((value) => encodeURIComponent(value))) {
      const responses = await Promise.all([
        ann.agent.get(`/api/books/${id}`),
        ann.agent.put(`/api/books/${id}`).send({}),
        ann.agent.delete(`/api/books/${id}`),
        ann.agent.put(`/api/books/${id}/favourite`),
        ann.agent.get(`/api/books/${id}/reviews`),
        ann.agent.put(`/api/books/${id}/reviews/mine`).send({ rating: 5 }),
        ann.agent.delete(`${url}/reviews/${id}`),
        ann.agent.post(`${url}/reviews/${id}/replies`).send({ body: 'Hi' }),
        ann.agent.delete(`${url}/reviews/${review.id}/replies/${id}`),
        ann.agent.delete(`${url}/reviews/${id}/replies/${reply.id}`),
      ]);

      for (const response of responses) {
        expect(response.status, `${response.request.method} ${id.slice(0, 40)}`).toBe(404);
        expect(response.body.error.code).toBe('NOT_FOUND');
      }
    }
    expect(await rowCounts()).toEqual(before);
  });

  it('accepts a UUID in upper case as the same id', async () => {
    const { book } = await library();

    const response = await request(app).get(`/api/books/${book.id.toUpperCase()}`);

    expect(response.status).toBe(200);
    expect(response.body.id).toBe(book.id);
  });

  it('stores markup and unusual Unicode exactly as sent and returns it as JSON, never as HTML', async () => {
    const { admin, ann, url, input, repliesUrl } = await library();
    const text =
      '<script>alert("x")</script> <img src=x onerror=alert(1)> 日本語 🔒 \u202Eright-to-left e\u0301 a\u200Bb "quotes" \\ back\\slash';

    const saved = await admin.agent
      .put(url)
      .send({ ...input, title: text, description: text })
      .expect(200);
    const review = await ann.agent.put(`${url}/reviews/mine`).send({ rating: 5, body: text });
    const reply = await ann.agent.post(repliesUrl).send({ body: text });

    expect(saved.headers['content-type']).toMatch(/^application\/json/);
    expect(saved.body.title).toBe(text);
    expect(saved.body.description).toBe(text);
    expect(review.body.body).toBe(text);
    expect(reply.body.body).toBe(text);
    expect((await request(app).get(url)).body.title).toBe(text);
  });

  it('replaces a lone surrogate instead of failing to store the text', async () => {
    const { admin, url, input } = await library();

    const saved = await admin.agent.put(url).send({ ...input, title: 'broken \ud83d pair' });

    expect(saved.status).toBe(200);
    expect(saved.body.title).toBe('broken \ufffd pair');
  });

  it('answers 400, not 500, when a text field contains a NUL character', async () => {
    const { owner, ann, url, input, repliesUrl } = await library();

    const responses = await Promise.all([
      owner.agent.post('/api/books').send({ ...input, title: 'nul\u0000title' }),
      owner.agent.put(url).send({ ...input, description: 'nul\u0000description' }),
      owner.agent.put(url).send({ ...input, authors: ['Nul\u0000Author'] }),
      ann.agent.put(`${url}/reviews/mine`).send({ rating: 3, body: 'nul\u0000review' }),
      ann.agent.post(repliesUrl).send({ body: 'nul\u0000reply' }),
      request(app)
        .post('/api/auth/register')
        .send({ email: 'nul@example.com', password: PASSWORD, firstName: 'Nul\u0000Name' }),
    ]);

    expect(responses.map((response) => response.status)).toEqual([400, 400, 400, 400, 400, 400]);
  });

  it('does not answer 500 when a query parameter contains a NUL character', async () => {
    const responses = await Promise.all([
      request(app).get('/api/books?q=wizard%00'),
      request(app).get('/api/books?genres=fantasy%00'),
      request(app).get('/api/authors?q=le%00guin'),
    ]);

    for (const response of responses) expect(response.status).toBeLessThan(500);
  });

  it('never stores anything from a request that contained a NUL character', async () => {
    const { owner, input } = await library();
    const before = await rowCounts();

    await owner.agent
      .post('/api/books')
      .send({ ...input, title: 'nul\u0000title', authors: ['Brand New Author'] });
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'nul@example.com', password: PASSWORD, firstName: 'Nul\u0000Name' });

    expect(await rowCounts()).toEqual(before);
  });

  it('answers a 4xx, not 500, for a path that is not valid percent-encoding', async () => {
    const responses = await Promise.all([
      request(app).get('/api/books/%E0%A4%A'),
      request(app).get('/api/books/%'),
      request(app).delete(`/api/books/${MISSING_ID}/reviews/%ZZ`),
    ]);

    for (const response of responses) {
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    }
  });

  it('accepts a query string that is not valid percent-encoding without failing', async () => {
    const response = await request(app).get('/api/books?q=%E0%A4%A&genres=%ZZ');

    expect(response.status).toBe(200);
    expect(response.body.items).toEqual([]);
  });
});

describe('who may do what to reviews and replies', () => {
  it('shows each viewer whether they may delete each review and reply', async () => {
    const { owner, ann, ben, admin, url } = await library();
    const flags = async (agent: { get(url: string): PromiseLike<Response> }) => {
      const [review] = (await agent.get(`${url}/reviews`)).body.items as Review[];
      return [review!.permissions.canDelete, review!.replies[0]!.permissions.canDelete];
    };

    // Ann wrote the review, Ben the reply, the owner added the book.
    expect(await flags(request(app))).toEqual([false, false]);
    expect(await flags(owner.agent)).toEqual([false, false]);
    expect(await flags(ann.agent)).toEqual([true, false]);
    expect(await flags(ben.agent)).toEqual([false, true]);
    expect(await flags(admin.agent)).toEqual([true, true]);
  });

  it('does not let the person who added a book delete reviews of it or replies under them', async () => {
    const { owner, url, review, repliesUrl, reply } = await library();

    await owner.agent.delete(`${url}/reviews/${review.id}`).expect(403);
    await owner.agent.delete(`${repliesUrl}/${reply.id}`).expect(403);

    expect(await rowCounts()).toMatchObject({ reviews: 1, reviewReplies: 1 });
  });

  it('lets someone review a book they added themselves, and anyone reply to any review', async () => {
    const { owner, ann, url, repliesUrl } = await library();

    await owner.agent.put(`${url}/reviews/mine`).send({ rating: 5 }).expect(200);
    await owner.agent.post(repliesUrl).send({ body: 'Glad you liked it.' }).expect(201);
    await ann.agent.post(repliesUrl).send({ body: 'I did.' }).expect(201);

    expect(await rowCounts()).toMatchObject({ reviews: 2, reviewReplies: 3 });
  });

  it('deletes a reply only through the URL of its own review and book', async () => {
    const { owner, ann, ben, fantasy, url, reply } = await library();
    const otherBook = (
      await owner.agent
        .post('/api/books')
        .send(bookInput({ title: 'Other', genreIds: [fantasy.id] }))
    ).body as Book;
    const otherUrl = `/api/books/${otherBook.id}`;
    const otherReview = (await ann.agent.put(`${otherUrl}/reviews/mine`).send({ rating: 2 }))
      .body as Review;
    const annsReview = (await ann.agent.get(url)).body.myReview as Review;

    // Ben wrote the reply, so only the path can be what stops these.
    await ben.agent.delete(`${otherUrl}/reviews/${annsReview.id}/replies/${reply.id}`).expect(404);
    await ben.agent.delete(`${url}/reviews/${otherReview.id}/replies/${reply.id}`).expect(404);
    await ben.agent.delete(`${otherUrl}/reviews/${otherReview.id}/replies/${reply.id}`).expect(404);
    expect(await prisma.reviewReply.count()).toBe(1);

    await ben.agent.delete(`${url}/reviews/${annsReview.id}/replies/${reply.id}`).expect(204);
  });

  it('writes a review or reply as the signed-in user, whatever the body claims', async () => {
    const { ann, ben, url, repliesUrl } = await library();

    const review = await ben.agent
      .put(`${url}/reviews/mine`)
      .send({ rating: 1, userId: ann.user.id });
    const reply = await ben.agent.post(repliesUrl).send({ body: 'Hi', userId: ann.user.id });

    expect(review.status).toBe(400);
    expect(reply.status).toBe(400);
    expect(await prisma.review.count({ where: { userId: ann.user.id } })).toBe(1);
    expect(await prisma.review.findFirstOrThrow({ where: { userId: ann.user.id } })).toMatchObject({
      rating: 4,
    });
  });
});
