import { ERROR_STATUS, type ErrorCode, type User } from '@book-library/shared';
import express, { type Express, type RequestHandler } from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { prisma } from '../src/db.js';
import { AppError, validationError } from '../src/lib/errors.js';
import { parseWith } from '../src/lib/validate.js';
import { requireAuth, requireRole } from '../src/middleware/auth.js';
import { errorHandler, routeNotFound } from '../src/middleware/error-handler.js';
import { app, resetDatabase } from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

/**
 * A minimal app around the real error handler. The product has no route that
 * fails on demand, so the handler's "unexpected error" branches are exercised
 * with a route that does.
 */
function appWith(handler: RequestHandler, user?: User): Express {
  const mini = express();
  mini.use((req, _res, next) => {
    if (user) req.user = user;
    next();
  });
  mini.get('/', handler);
  mini.use(routeNotFound);
  mini.use(errorHandler);
  return mini;
}

const INTERNAL_ERROR_BODY = {
  error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
};

describe('error handler', () => {
  it('answers 500 for an unexpected exception without leaking its message or stack', async () => {
    const mini = appWith(() => {
      throw new Error('connect ECONNREFUSED postgresql://library:s3cret@db:5432/library');
    });

    const response = await request(mini).get('/');

    expect(response.status).toBe(500);
    expect(response.body).toEqual(INTERNAL_ERROR_BODY);
    expect(response.text).not.toContain('s3cret');
    expect(response.text).not.toContain('ECONNREFUSED');
    expect(response.text).not.toMatch(/\bat .+:\d+:\d+/); // no stack frames
  });

  it('answers 500 the same way when an async handler rejects', async () => {
    const mini = appWith(async () => {
      await Promise.resolve();
      throw new TypeError("Cannot read properties of undefined (reading 'passwordHash')");
    });

    const response = await request(mini).get('/');

    expect(response.status).toBe(500);
    expect(response.body).toEqual(INTERNAL_ERROR_BODY);
  });

  it('answers 500 when something that is not an Error is thrown', async () => {
    const mini = appWith(() => {
      throw 'a bare string with internal detail';
    });

    const response = await request(mini).get('/');

    expect(response.status).toBe(500);
    expect(response.body).toEqual(INTERNAL_ERROR_BODY);
  });

  it('does not trust a status carried by an error it does not recognise', async () => {
    const mini = appWith(() => {
      throw Object.assign(new Error('internal detail'), { status: 200 });
    });

    const response = await request(mini).get('/');

    expect(response.status).toBe(500);
    expect(response.body).toEqual(INTERNAL_ERROR_BODY);
  });

  it.each(Object.entries(ERROR_STATUS) as [ErrorCode, number][])(
    'sends %s with status %i in the standard envelope',
    async (code, status) => {
      const mini = appWith(() => {
        throw new AppError(code, `Message for ${code}`);
      });

      const response = await request(mini).get('/');

      expect(response.status).toBe(status);
      expect(response.body).toEqual({ error: { code, message: `Message for ${code}` } });
    },
  );

  it('includes field details only when the error has them', async () => {
    const mini = appWith(() => {
      throw validationError([{ path: 'title', message: 'Title is required' }]);
    });

    const response = await request(mini).get('/');

    expect(response.status).toBe(400);
    expect(response.body.error.details).toEqual([{ path: 'title', message: 'Title is required' }]);
  });

  it('closes the connection instead of writing a second response once headers are sent', async () => {
    const mini = appWith((_req, res) => {
      res.status(200).write('partial');
      throw new Error('failed half way through');
    });

    // The client sees a broken response, never a JSON error glued onto the first one.
    await expect(request(mini).get('/')).rejects.toThrow();
  });
});

describe('malformed requests to the real app', () => {
  const postJson = (body: string) =>
    request(app).post('/api/auth/login').set('Content-Type', 'application/json').send(body);

  it('answers 400 VALIDATION_ERROR for a body that is not valid JSON', async () => {
    const response = await postJson('{"email": "reader@example.com", "password": ');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'The request body is not valid JSON.' },
    });
  });

  it('answers 400 for JSON that is not an object', async () => {
    for (const body of ['"just a string"', '42', 'null', 'true']) {
      const response = await postJson(body);

      expect(response.status, body).toBe(400);
      expect(response.body.error.code, body).toBe('VALIDATION_ERROR');
    }
  });

  it('answers 400 for a JSON array where an object is expected', async () => {
    const response = await postJson('[{"email":"reader@example.com","password":"x"}]');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses a body over 100 kB without reading it into a query', async () => {
    const response = await postJson(
      JSON.stringify({ email: 'reader@example.com', password: 'x'.repeat(101 * 1024) }),
    );

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'VALIDATION_ERROR', message: 'The request body is too large.' },
    });
  });

  it('answers 400, not 500, when a write has no body at all', async () => {
    const response = await request(app).post('/api/auth/login');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('answers 400, not 500, when the body is not sent as JSON', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'text/plain')
      .send('email=reader@example.com&password=x');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('ignores a __proto__ key in the body instead of letting it reach the schema as a field', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send(
        '{"__proto__":{"role":"ADMIN"},"email":"proto@example.com","password":"long-enough-pw","firstName":"P"}',
      );

    // Whether it is refused or ignored, it must never produce an admin or a 500.
    expect([201, 400]).toContain(response.status);
    expect(await prisma.user.count({ where: { role: 'ADMIN' } })).toBe(0);
    expect(({} as Record<string, unknown>).role).toBeUndefined();
  });
});

describe('unknown routes', () => {
  it('answers 404 NOT_FOUND in the standard envelope for an unknown /api path', async () => {
    const response = await request(app).get('/api/no-such-thing');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
  });

  it('answers 404 for a method a known path does not support', async () => {
    for (const send of [
      () => request(app).patch('/api/books/3f2c1a9e-8b7d-4c6a-9e5f-1a2b3c4d5e6f').send({}),
      () => request(app).delete('/api/books'),
      () => request(app).put('/api/auth/login').send({}),
      () => request(app).post('/api/genres').send({ name: 'New' }),
      () => request(app).post('/api/health'),
    ]) {
      const response = await send();

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('answers 404 as JSON outside /api too, never an HTML error page', async () => {
    const response = await request(app).get('/admin.php');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

describe('parseWith', () => {
  const schema = z.strictObject({
    title: z.string(),
    publisher: z.strictObject({ name: z.string(), city: z.string().optional() }),
    editions: z.array(z.strictObject({ year: z.number() })),
  });

  function detailsFor(data: unknown) {
    try {
      parseWith(schema, data);
    } catch (error) {
      if (error instanceof AppError) return error.details;
      throw error;
    }
    throw new Error('Expected parseWith to throw');
  }

  it('returns the parsed value when the data is valid', () => {
    const data = { title: 'Dune', publisher: { name: 'Chilton' }, editions: [{ year: 1965 }] };

    expect(parseWith(schema, data)).toEqual(data);
  });

  it('reports each unknown key by its full path, including inside objects and arrays', () => {
    const details = detailsFor({
      title: 'Dune',
      extra: true,
      publisher: { name: 'Chilton', country: 'US', vat: 1 },
      editions: [{ year: 1965 }, { year: 1984, isbn: 'x' }],
    });

    expect(details).toEqual(
      expect.arrayContaining([
        { path: 'extra', message: 'Unknown field' },
        { path: 'publisher.country', message: 'Unknown field' },
        { path: 'publisher.vat', message: 'Unknown field' },
        { path: 'editions.1.isbn', message: 'Unknown field' },
      ]),
    );
    expect(details).toHaveLength(4);
  });

  it('reports a wrong value by the dot path of the field', () => {
    const details = detailsFor({
      title: 'Dune',
      publisher: { name: 7 },
      editions: [{ year: 1965 }, { year: 'x' }],
    });

    expect(details?.map((detail) => detail.path).sort()).toEqual([
      'editions.1.year',
      'publisher.name',
    ]);
  });

  it('throws a 400 VALIDATION_ERROR', () => {
    expect(() => parseWith(schema, null)).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR', status: 400 }),
    );
  });
});

describe('requireAuth and requireRole', () => {
  const ok: RequestHandler = (_req, res) => res.json({ ok: true });
  const reader: User = { id: 'u1', email: 'reader@example.com', name: 'Reader', role: 'USER' };
  const admin: User = { id: 'u2', email: 'admin@example.com', name: 'Admin', role: 'ADMIN' };

  function guarded(guard: RequestHandler, user?: User): Express {
    const mini = express();
    mini.use((req, _res, next) => {
      if (user) req.user = user;
      next();
    });
    mini.get('/', guard, ok);
    mini.use(errorHandler);
    return mini;
  }

  it('answers 401 to a guest and lets any signed-in user through requireAuth', async () => {
    const guest = await request(guarded(requireAuth)).get('/');
    expect(guest.status).toBe(401);
    expect(guest.body.error.code).toBe('UNAUTHENTICATED');

    await request(guarded(requireAuth, reader)).get('/').expect(200, { ok: true });
  });

  it('answers 401 to a guest and 403 to a signed-in user without the role', async () => {
    const guest = await request(guarded(requireRole('ADMIN'))).get('/');
    expect(guest.status).toBe(401);
    expect(guest.body.error.code).toBe('UNAUTHENTICATED');

    const user = await request(guarded(requireRole('ADMIN'), reader)).get('/');
    expect(user.status).toBe(403);
    expect(user.body.error.code).toBe('FORBIDDEN');
  });

  it('lets through a user holding any one of the listed roles', async () => {
    await request(guarded(requireRole('ADMIN'), admin))
      .get('/')
      .expect(200);
    await request(guarded(requireRole('USER', 'ADMIN'), reader))
      .get('/')
      .expect(200);
    await request(guarded(requireRole('USER'), admin))
      .get('/')
      .expect(403);
  });
});
