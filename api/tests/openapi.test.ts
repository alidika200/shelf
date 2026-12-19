import {
  bookListQuerySchema,
  LIMITS,
  type Book,
  type Review,
  type ReviewReply,
} from '@book-library/shared';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import express from 'express';
import helmet from 'helmet';
import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { docsRouter } from '../src/docs/docs.routes.js';
import { openApiDocument } from '../src/docs/openapi.js';
import {
  HTTP_METHODS,
  type HttpMethod,
  type JsonSchema,
  type OperationObject,
} from '../src/docs/openapi.types.js';
import {
  app,
  bookInput,
  createGenres,
  createUser,
  PASSWORD,
  resetDatabase,
  signedInAgent,
  approveAllBooks,
} from './helpers.js';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

/** Every operation in the document, keyed the way a route is written: `GET /api/books/{id}`. */
const operations = new Map<string, OperationObject>(
  Object.entries(openApiDocument.paths).flatMap(([path, item]) =>
    HTTP_METHODS.flatMap((method) => {
      const operation = item[method];
      return operation ? [[routeKey(method, path), operation] as const] : [];
    }),
  ),
);

function routeKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${path}`;
}

/** Follows a `#/a/b` pointer from the root of the document. */
function resolvePointer(pointer: string): unknown {
  return pointer
    .replace(/^#\//, '')
    .split('/')
    .reduce<unknown>(
      (node, key) =>
        typeof node === 'object' && node !== null
          ? (node as Record<string, unknown>)[key]
          : undefined,
      openApiDocument,
    );
}

/** Every `$ref` anywhere in the document. */
function collectRefs(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(collectRefs);
  if (typeof node !== 'object' || node === null) return [];
  return Object.entries(node).flatMap(([key, value]) =>
    key === '$ref' && typeof value === 'string' ? [value] : collectRefs(value),
  );
}

describe('the OpenAPI document', () => {
  it('is served, uncached, at /api/openapi.json', async () => {
    const response = await request(app).get('/api/openapi.json');

    expect(response.status).toBe(200);
    expect(response.type).toBe('application/json');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body).toEqual(JSON.parse(JSON.stringify(openApiDocument)));
  });

  it('has the required top-level structure of OpenAPI 3.1', () => {
    expect(openApiDocument.openapi).toMatch(/^3\.1\.\d+$/);
    expect(openApiDocument.info.title).toBeTruthy();
    expect(openApiDocument.info.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(operations.size).toBeGreaterThan(0);
  });

  it('has no dangling $ref', () => {
    const refs = collectRefs(openApiDocument);

    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(resolvePointer(ref), `${ref} does not resolve`).toBeDefined();
    }
  });

  it('gives every operation a unique id, a declared tag, a success response and an access rule', () => {
    const tags = openApiDocument.tags.map((tag) => tag.name);
    const ids = [...operations.values()].map((operation) => operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);

    for (const [route, operation] of operations) {
      expect(tags, route).toEqual(expect.arrayContaining(operation.tags));
      expect(operation.summary, route).toBeTruthy();
      expect(operation.description, route).toMatch(/^\*\*Access: /);
      expect(
        Object.keys(operation.responses).some((status) => status.startsWith('2')),
        `${route} has no 2xx response`,
      ).toBe(true);
      for (const requirement of operation.security) {
        for (const scheme of Object.keys(requirement)) {
          expect(openApiDocument.components.securitySchemes, route).toHaveProperty(scheme);
        }
      }
    }
  });

  it('declares exactly the parameters each path template names', () => {
    for (const [route, operation] of operations) {
      const inTemplate = [...route.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
      const declared = (operation.parameters ?? [])
        .map((parameter) =>
          '$ref' in parameter
            ? (resolvePointer(parameter.$ref) as { name: string; in: string })
            : parameter,
        )
        .filter((parameter) => parameter.in === 'path')
        .map((parameter) => parameter.name);

      expect(declared, route).toEqual(inTemplate);
    }
  });

  it('requires a session cookie exactly where the API answers a guest with 401', async () => {
    const id = '11111111-1111-4111-8111-111111111111';

    for (const [route, operation] of operations) {
      const [method, template] = route.split(' ') as [string, string];
      const url = template.replace(/\{\w+\}/g, id);
      const response = await request(app)[method.toLowerCase() as HttpMethod](url);
      // `{}` among the alternatives means the operation also works without a session.
      const sessionRequired =
        operation.security.length > 0 &&
        operation.security.every((requirement) => Object.keys(requirement).length > 0);

      expect(response.status === 401, route).toBe(sessionRequired);
    }
  });
});

describe('request schemas', () => {
  // Spot checks that the document really is generated from the shared Zod
  // schemas: values that exist only there show up here.
  it('carries the rules of the shared Zod schemas, including piped validators', () => {
    const body = operations.get('POST /api/auth/register')?.requestBody?.content['application/json']
      .schema as {
      properties: Record<string, JsonSchema>;
      additionalProperties: boolean;
      required: string[];
    };

    expect(body.additionalProperties).toBe(false);
    expect(body.required).toEqual(['firstName', 'email', 'password']);
    expect(body.properties).not.toHaveProperty('name');
    expect(body.properties.firstName).toMatchObject({
      minLength: 1,
      maxLength: LIMITS.userName.max,
    });
    expect(body.properties.lastName).toMatchObject({
      type: 'string',
      maxLength: LIMITS.userName.max,
      description: expect.stringMatching(/optional/i),
    });
    expect(body.properties.email).toMatchObject({
      maxLength: LIMITS.email.max,
      allOf: [expect.objectContaining({ format: 'email' })],
    });
  });

  it('documents query parameters as the client sends them', () => {
    const parameters = operations.get('GET /api/books')?.parameters ?? [];
    const byName = new Map(
      parameters.flatMap((parameter) =>
        'name' in parameter ? [[parameter.name, parameter] as const] : [],
      ),
    );

    expect([...byName.keys()]).toEqual(Object.keys(bookListQuerySchema.shape));
    // A boolean filter travels as text, and the page size as digits.
    expect(byName.get('mine')?.schema).toEqual({ type: 'string', enum: ['true', 'false'] });
    expect(byName.get('limit')).toMatchObject({
      required: false,
      schema: {
        type: 'integer',
        default: LIMITS.pageSize.default,
        maximum: LIMITS.pageSize.max,
      },
    });
  });
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** The fields of Express's internal route table that the walk below relies on. */
interface Layer {
  /** Present on a layer that ends in a handler for one path. */
  route?: { path: string; methods: Record<string, boolean> };
  /** The path given to `use()`: the mount point of a nested router. */
  rawPath: string;
  handle: { stack?: Layer[] };
}

/**
 * Every route registered under `stack`, read from Express's own table so the
 * list cannot go stale. Plain middleware (no route, no nested stack) is skipped.
 */
function registeredRoutes(stack: Layer[], prefix = ''): string[] {
  return stack.flatMap((layer) => {
    if (layer.route) {
      const path = `${prefix}${layer.route.path}`
        .replace(/:(\w+)/g, '{$1}') // Express `:id` -> OpenAPI `{id}`
        .replace(/(.)\/$/, '$1'); // a router's own `/` adds a trailing slash
      return Object.keys(layer.route.methods).map((method) => routeKey(method, path));
    }
    return layer.handle.stack ? registeredRoutes(layer.handle.stack, prefix + layer.rawPath) : [];
  });
}

const stackOf = (router: unknown) => (router as { stack: Layer[] }).stack;

describe('routes', () => {
  it('documents every route the app registers, and nothing else', () => {
    // The documentation's own routes are the only ones left out of the document.
    const docsRoutes = registeredRoutes(stackOf(docsRouter), '/api');
    const apiRoutes = registeredRoutes(stackOf(app.router)).filter(
      (route) => !docsRoutes.includes(route),
    );

    expect(docsRoutes.length).toBeGreaterThan(0);
    expect([...operations.keys()].sort()).toEqual(apiRoutes.sort());
  });
});

// ---------------------------------------------------------------------------
// Swagger UI
// ---------------------------------------------------------------------------

describe('GET /api/docs', () => {
  it('serves a page whose every asset is a same-origin file that loads', async () => {
    const page = await request(app).get('/api/docs');

    expect(page.status).toBe(200);
    expect(page.type).toBe('text/html');
    expect(page.headers['cache-control']).toBe('private, no-store');
    expect(page.text).not.toMatch(/https?:\/\//);
    // No inline script, or the page would need a weaker script-src.
    expect(page.text).not.toMatch(/<script(?![^>]*\ssrc=)/);

    const urls = [...page.text.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]!);
    expect(urls.map((url) => url.split('.').pop()).sort()).toEqual(['css', 'js', 'js', 'png']);
    for (const url of urls) {
      const asset = await request(app).get(url);
      expect(asset.status, url).toBe(200);
      expect(asset.type, url).toBe(
        { css: 'text/css', js: 'text/javascript', png: 'image/png' }[url.split('.').pop()!],
      );
    }
  });

  it('points Swagger UI at the document', async () => {
    const initializer = await request(app).get('/api/docs/initializer.js');

    expect(initializer.text).toContain("url: '/api/openapi.json'");
  });

  it('exposes only the package files the page uses', async () => {
    for (const file of ['index.html', 'package.json', 'swagger-ui-bundle.js.map']) {
      const response = await request(app).get(`/api/docs/assets/${file}`);
      expect(response.status, file).toBe(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('drops one directive from the page’s policy and leaves the rest of the API on helmet’s default', async () => {
    // A route of its own: Express's built-in 404 replaces the policy with a stricter one.
    const bare = express().use(helmet(), (_req, res) => res.end());
    const reference = await request(bare).get('/');
    const helmetDefault = reference.headers['content-security-policy']!;
    const policyOf = async (url: string) =>
      (await request(app).get(url)).headers['content-security-policy'];

    expect(helmetDefault).toContain(';upgrade-insecure-requests');
    for (const url of ['/api/health', '/api/books', '/api/openapi.json', '/api/no-such-route']) {
      expect(await policyOf(url), url).toBe(helmetDefault);
    }
    expect(await policyOf('/api/docs')).toBe(
      helmetDefault.replace(';upgrade-insecure-requests', ''),
    );
  });
});

// ---------------------------------------------------------------------------
// Response drift
// ---------------------------------------------------------------------------

const ajv = new Ajv2020({ allErrors: true });
addFormats.default(ajv);
// Ajv resolves `#/...` inside the schema it is compiling, so the documented
// schemas are registered under an id and every reference is pointed at it.
const SCHEMAS_ID = 'https://book-library.test/openapi';
const withAbsoluteRefs = (schema: JsonSchema) =>
  JSON.parse(
    JSON.stringify(schema).replaceAll('#/components/schemas/', `${SCHEMAS_ID}#/$defs/`),
  ) as JsonSchema;
ajv.addSchema(withAbsoluteRefs({ $id: SCHEMAS_ID, $defs: openApiDocument.components.schemas }));

const validators = new Map<JsonSchema, ValidateFunction>();

function validatorFor(schema: JsonSchema): ValidateFunction {
  const validator = validators.get(schema) ?? ajv.compile(withAbsoluteRefs(schema));
  validators.set(schema, validator);
  return validator;
}

/**
 * Checks a real response against what the document says the operation returns:
 * the status must be listed and the body must match the schema listed for it.
 * The response schemas are closed objects, so an undocumented field fails too.
 */
function expectDocumented(route: string, response: Response): void {
  const operation = operations.get(route);
  expect(operation, `${route} is not in the document`).toBeDefined();
  const documented = operation!.responses[response.status];
  expect(documented, `${route} does not document status ${response.status}`).toBeDefined();

  const schema = documented!.content?.['application/json'].schema;
  if (!schema) {
    expect(response.text, `${route} ${response.status} should have no body`).toBe('');
    return;
  }
  const validate = validatorFor(schema);
  expect(
    validate(response.body),
    `${route} ${response.status}: ${ajv.errorsText(validate.errors)}`,
  ).toBe(true);
}

describe('responses match the documented schemas', () => {
  it('for the successful response of every operation', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const reader = await signedInAgent('reader@example.com');
    const admin = await signedInAgent('admin@example.com', 'ADMIN');
    const agent = request.agent(app);
    const checked: string[] = [];
    const check = (route: string, response: Response) => {
      expect(response.status, route).toBeLessThan(300);
      expectDocumented(route, response);
      checked.push(route);
    };

    check('GET /api/health', await agent.get('/api/health'));
    check('GET /api/auth/me', await agent.get('/api/auth/me'));
    const credentials = { email: 'owner@example.com', password: PASSWORD };
    check(
      'POST /api/auth/register',
      await agent.post('/api/auth/register').send({ ...credentials, firstName: 'Owner' }),
    );
    check('POST /api/auth/logout', await agent.post('/api/auth/logout'));
    check('POST /api/auth/login', await agent.post('/api/auth/login').send(credentials));
    check('GET /api/auth/me', await agent.get('/api/auth/me'));

    const input = bookInput({ genreIds: [fantasy!.id], coverUrl: 'https://example.com/c.jpg' });
    const created = await agent.post('/api/books').send(input);
    check('POST /api/books', created);
    const book = created.body as Book;
    const bookUrl = `/api/books/${book.id}`;
    check('PUT /api/books/{id}', await agent.put(bookUrl).send({ ...input, description: null }));
    // A user's book is pending; the steps below need it in the catalogue.
    check('POST /api/books/{id}/approve', await admin.agent.post(`${bookUrl}/approve`));
    check('GET /api/books/similar', await agent.get('/api/books/similar?title=earthsea+wizard'));
    check(
      'PUT /api/books/{id}/shelf',
      await agent.put(`${bookUrl}/shelf`).send({ shelf: 'READING' }),
    );
    check('GET /api/books/{id}/related', await agent.get(`${bookUrl}/related`));
    check(
      'PUT /api/preferences',
      await agent.put('/api/preferences').send({ genreIds: [fantasy!.id] }),
    );
    check('GET /api/preferences', await agent.get('/api/preferences'));
    check('GET /api/recommendations', await reader.agent.get('/api/recommendations'));
    check('GET /api/recommendations', await request(app).get('/api/recommendations'));
    check('GET /api/shelves', await agent.get('/api/shelves'));
    const collection = await agent.post('/api/collections').send({ name: 'Summer' });
    check('POST /api/collections', collection);
    const collectionUrl = `/api/collections/${(collection.body as { id: string }).id}`;
    check('PUT /api/collections/{id}', await agent.put(collectionUrl).send({ name: 'Autumn' }));
    check(
      'PUT /api/books/{id}/collections',
      await agent.put(`${bookUrl}/collections`).send({ collectionIds: [collection.body.id] }),
    );
    check('GET /api/collections', await agent.get('/api/collections'));
    check('PUT /api/books/{id}/favourite', await agent.put(`${bookUrl}/favourite`));
    check('DELETE /api/books/{id}/favourite', await agent.delete(`${bookUrl}/favourite`));

    const saved = await agent.put(`${bookUrl}/reviews/mine`).send({ rating: 4, body: 'Good.' });
    check('PUT /api/books/{id}/reviews/mine', saved);
    const reviewUrl = `${bookUrl}/reviews/${(saved.body as Review).id}`;
    const replied = await reader.agent.post(`${reviewUrl}/replies`).send({ body: 'Agreed.' });
    check('POST /api/books/{id}/reviews/{reviewId}/replies', replied);

    // Read while the book has a rating, the caller's own review and a reply,
    // so the nested and nullable parts of the schemas are all exercised.
    check('GET /api/books/{id}', await agent.get(bookUrl));
    check('GET /api/books/{id}', await request(app).get(bookUrl));
    check('GET /api/books', await agent.get('/api/books?limit=1&sort=rating'));
    check('GET /api/books/{id}/reviews', await agent.get(`${bookUrl}/reviews`));
    check('GET /api/genres', await agent.get('/api/genres'));
    check('GET /api/authors', await agent.get('/api/authors?q=le'));

    check(
      'DELETE /api/books/{id}/reviews/{reviewId}/replies/{replyId}',
      await reader.agent.delete(`${reviewUrl}/replies/${(replied.body as ReviewReply).id}`),
    );
    check('DELETE /api/books/{id}/reviews/{reviewId}', await agent.delete(reviewUrl));
    check('DELETE /api/collections/{id}', await agent.delete(collectionUrl));
    check('DELETE /api/books/{id}/shelf', await agent.delete(`${bookUrl}/shelf`));
    check('GET /api/users', await admin.agent.get('/api/users'));
    check(
      'PUT /api/users/{id}/role',
      await admin.agent.put(`/api/users/${reader.user.id}/role`).send({ role: 'VOLUNTEER' }),
    );
    // Rejecting hands the book back to its submitter, who may then delete it.
    check(
      'POST /api/books/{id}/reject',
      await admin.agent.post(`${bookUrl}/reject`).send({ reason: 'Duplicate' }),
    );
    check('DELETE /api/books/{id}', await agent.delete(bookUrl));

    // A new endpoint has to be added to this journey before the suite passes.
    expect([...new Set(checked)].sort()).toEqual([...operations.keys()].sort());
  });

  it('for a page that has a next cursor', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const { agent } = await signedInAgent('admin@example.com', 'ADMIN');
    for (const title of ['Dune', 'Cosmos']) {
      await agent
        .post('/api/books')
        .send(bookInput({ title, genreIds: [fantasy!.id] }))
        .expect(201);
    }

    const page = await agent.get('/api/books?limit=1');

    expect(page.body.nextCursor).toEqual(expect.any(String));
    expectDocumented('GET /api/books', page);
  });

  it('for each kind of error, with the status the document gives it', async () => {
    const [fantasy] = await createGenres('Fantasy');
    const owner = await signedInAgent('owner@example.com');
    const other = await signedInAgent('other@example.com');
    await createUser('taken@example.com');
    const created = await owner.agent
      .post('/api/books')
      .send(bookInput({ genreIds: [fantasy!.id] }))
      .expect(201);
    const bookUrl = `/api/books/${(created.body as Book).id}`;
    await approveAllBooks(); // visible to the other user, who still may not delete it
    const guest = request(app);
    const expectError = (route: string, response: Response, status: number, code: string) => {
      expect(response.status, route).toBe(status);
      expect(response.body.error.code, route).toBe(code);
      expectDocumented(route, response);
    };

    expectError(
      'POST /api/books',
      await owner.agent.post('/api/books').send({ title: '', pages: 3 }),
      400,
      'VALIDATION_ERROR',
    );
    expectError('GET /api/books', await guest.get('/api/books?limit=0'), 400, 'VALIDATION_ERROR');
    expectError(
      'GET /api/books',
      await guest.get('/api/books?favourites=true'),
      401,
      'UNAUTHENTICATED',
    );
    expectError(
      'PUT /api/books/{id}/favourite',
      await guest.put(`${bookUrl}/favourite`),
      401,
      'UNAUTHENTICATED',
    );
    expectError(
      'POST /api/auth/login',
      await guest.post('/api/auth/login').send({ email: 'taken@example.com', password: 'wrong' }),
      401,
      'INVALID_CREDENTIALS',
    );
    expectError('DELETE /api/books/{id}', await other.agent.delete(bookUrl), 403, 'FORBIDDEN');
    expectError(
      'POST /api/auth/logout',
      await guest.post('/api/auth/logout').set('Origin', 'https://evil.example'),
      403,
      'FORBIDDEN',
    );
    expectError('GET /api/books/{id}', await guest.get('/api/books/not-a-uuid'), 404, 'NOT_FOUND');
    expectError(
      'POST /api/auth/register',
      await guest
        .post('/api/auth/register')
        .send({ email: 'taken@example.com', password: PASSWORD, firstName: 'Again' }),
      409,
      'EMAIL_TAKEN',
    );
  });
});
