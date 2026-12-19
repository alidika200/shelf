import type { Express } from 'express';
import request, { type Response } from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db.js';
import { createUser, PASSWORD, resetDatabase } from './helpers.js';

/**
 * `config` is computed once, when the module is first imported. To test other
 * settings each test stubs the environment and imports a fresh copy of the
 * module graph, so nothing here depends on the values the rest of the suite
 * runs with.
 */

type Env = Record<string, string | undefined>;

/** Every variable `config.ts` reads, unset, so defaults can be observed. */
const UNSET: Env = {
  NODE_ENV: undefined,
  PORT: undefined,
  WEB_ORIGIN: undefined,
  SESSION_TTL_DAYS: undefined,
  BCRYPT_COST: undefined,
  TRUST_PROXY: undefined,
  AUTH_RATE_LIMIT_MAX: undefined,
  COOKIE_SECURE: undefined,
  SEED_ON_START: undefined,
};

function stub(env: Env): void {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
}

async function loadConfig(env: Env) {
  vi.resetModules();
  stub(env);
  return (await import('../src/config.js')).config;
}

const freshClients: { $disconnect(): Promise<void> }[] = [];

/** The whole app, built from a fresh module graph under `env`. */
async function loadApp(env: Env): Promise<Express> {
  vi.resetModules();
  stub(env);
  const { createApp } = await import('../src/app.js');
  // The fresh graph has its own database client; close it after the test.
  freshClients.push((await import('../src/db.js')).prisma);
  return createApp();
}

beforeEach(resetDatabase);
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
  await Promise.all(freshClients.splice(0).map((client) => client.$disconnect()));
});
afterAll(() => prisma.$disconnect());

const setCookie = (response: Response): string => {
  const header = response.headers['set-cookie'] as unknown as string[] | undefined;
  return header?.[0] ?? '';
};

describe('configuration defaults', () => {
  it('runs in development on port 3000 with safe defaults when only DATABASE_URL is set', async () => {
    const config = await loadConfig(UNSET);

    expect(config).toMatchObject({
      env: 'development',
      isProduction: false,
      isTest: false,
      port: 3000,
      allowedOrigins: ['http://localhost:5173'],
      session: { cookieName: 'session', cookieSecure: false, ttlMs: 7 * 24 * 60 * 60 * 1000 },
      bcryptCost: 12,
      trustProxy: 0,
      authRateLimitMax: 20,
      seedOnStart: false,
    });
  });

  it('uses a Secure, __Host- prefixed session cookie in production', async () => {
    const config = await loadConfig({ ...UNSET, NODE_ENV: 'production' });

    expect(config.isProduction).toBe(true);
    expect(config.session).toMatchObject({ cookieName: '__Host-session', cookieSecure: true });
  });

  it('lets COOKIE_SECURE override the production default in both directions', async () => {
    const plainHttp = await loadConfig({
      ...UNSET,
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false',
    });
    expect(plainHttp.session).toMatchObject({ cookieName: 'session', cookieSecure: false });

    const httpsInDev = await loadConfig({ ...UNSET, COOKIE_SECURE: 'true' });
    expect(httpsInDev.session).toMatchObject({ cookieName: '__Host-session', cookieSecure: true });
  });

  it('reads several web origins, ignoring spaces, empty entries and a trailing slash', async () => {
    const config = await loadConfig({
      ...UNSET,
      WEB_ORIGIN: ' https://library.example/ , https://preview.example ,, http://localhost:5173/',
    });

    expect(config.allowedOrigins).toEqual([
      'https://library.example',
      'https://preview.example',
      'http://localhost:5173',
    ]);
  });

  it('coerces numeric settings from their string form', async () => {
    const config = await loadConfig({
      ...UNSET,
      PORT: '8123',
      SESSION_TTL_DAYS: '1',
      BCRYPT_COST: '10',
      TRUST_PROXY: '2',
      AUTH_RATE_LIMIT_MAX: '5',
      SEED_ON_START: 'true',
    });

    expect(config).toMatchObject({
      port: 8123,
      session: { ttlMs: 24 * 60 * 60 * 1000 },
      bcryptCost: 10,
      trustProxy: 2,
      authRateLimitMax: 5,
      seedOnStart: true,
    });
  });
});

describe('configuration that must stop the server from starting', () => {
  it('refuses to start without a database URL', async () => {
    await expect(loadConfig({ ...UNSET, DATABASE_URL: undefined })).rejects.toThrow(
      /Invalid environment configuration:\n\s+DATABASE_URL: /,
    );
    await expect(loadConfig({ ...UNSET, DATABASE_URL: '' })).rejects.toThrow(
      'DATABASE_URL is required',
    );
  });

  it.each([
    ['NODE_ENV', 'staging'],
    ['PORT', 'http'],
    ['PORT', '0'],
    ['PORT', '80.5'],
    ['SESSION_TTL_DAYS', '0'],
    ['BCRYPT_COST', '3'], // below what bcrypt accepts
    ['BCRYPT_COST', '16'], // slow enough to be a denial of service
    ['TRUST_PROXY', '-1'],
    ['TRUST_PROXY', 'true'],
    ['AUTH_RATE_LIMIT_MAX', '0'],
    ['COOKIE_SECURE', 'yes'],
    ['SEED_ON_START', '1'],
  ])('refuses %s=%s and names the variable', async (name, value) => {
    await expect(loadConfig({ ...UNSET, [name]: value })).rejects.toThrow(
      new RegExp(`Invalid environment configuration:\\n\\s+${name}: `),
    );
  });

  it('lists every problem at once and never prints the database password', async () => {
    const attempt = loadConfig({ ...UNSET, PORT: 'x', BCRYPT_COST: '99' });

    await expect(attempt).rejects.toThrow(/PORT: [^\n]+\n\s+BCRYPT_COST: /);
    await expect(attempt).rejects.not.toThrow(/library:library/);
  });
});

describe('session cookie over HTTPS', () => {
  const credentials = { email: 'reader@example.com', password: PASSWORD };

  it('issues a __Host- cookie that is Secure, host-only and scoped to the whole site', async () => {
    const app = await loadApp({ COOKIE_SECURE: 'true' });
    await createUser(credentials.email);

    const cookie = setCookie(await request(app).post('/api/auth/login').send(credentials));

    expect(cookie).toMatch(/^__Host-session=[\w-]{43};/);
    expect(cookie).toMatch(/; Secure/i);
    expect(cookie).toMatch(/; Path=\/(;|$)/i);
    expect(cookie).toMatch(/; HttpOnly/i);
    expect(cookie).toMatch(/; SameSite=Strict/i);
    expect(cookie).not.toMatch(/Domain=/i); // a Domain attribute voids the __Host- guarantee
  });

  it('reads the session only from the prefixed cookie', async () => {
    const app = await loadApp({ COOKIE_SECURE: 'true' });
    await createUser(credentials.email);
    const login = await request(app).post('/api/auth/login').send(credentials);
    const token = /^__Host-session=([^;]+)/.exec(setCookie(login))![1]!;

    const prefixed = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `__Host-session=${token}`);
    const unprefixed = await request(app).get('/api/auth/me').set('Cookie', `session=${token}`);

    expect(prefixed.body.user).toMatchObject({ email: credentials.email });
    // A sibling subdomain can plant a plain "session" cookie; it must not count.
    expect(unprefixed.body).toEqual({ user: null });
  });

  it('clears the cookie with the same attributes, as browsers require for a __Host- cookie', async () => {
    const app = await loadApp({ COOKIE_SECURE: 'true' });

    const cookie = setCookie(await request(app).post('/api/auth/logout'));

    expect(cookie).toMatch(/^__Host-session=;/);
    expect(cookie).toMatch(/; Secure/i);
    expect(cookie).toMatch(/; Path=\/(;|$)/i);
    expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('expires the cookie and the stored session after SESSION_TTL_DAYS', async () => {
    const app = await loadApp({ SESSION_TTL_DAYS: '2' });
    await createUser(credentials.email);
    const before = Date.now();

    const login = await request(app).post('/api/auth/login').send(credentials);

    const after = Date.now();
    const twoDays = 2 * 24 * 60 * 60 * 1000;
    const session = await prisma.session.findFirstOrThrow();
    expect(session.expiresAt.getTime()).toBeGreaterThanOrEqual(before + twoDays);
    expect(session.expiresAt.getTime()).toBeLessThanOrEqual(after + twoDays);
    // The cookie carries the same moment, to the second (cookie dates have no milliseconds).
    const expires = new Date(/Expires=([^;]+)/.exec(setCookie(login))![1]!).getTime();
    expect(Math.abs(expires - session.expiresAt.getTime())).toBeLessThan(1000);
  });
});

describe('auth rate limit', () => {
  const wrong = { email: 'reader@example.com', password: 'not-the-password' };
  const attempt = (app: Express) => request(app).post('/api/auth/login').send(wrong);

  it('allows AUTH_RATE_LIMIT_MAX attempts, then answers 429 RATE_LIMITED', async () => {
    const app = await loadApp({ AUTH_RATE_LIMIT_MAX: '3' });

    for (let i = 0; i < 3; i += 1) await attempt(app).expect(401);
    const blocked = await attempt(app);

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many attempts. Please try again in a few minutes.',
      },
    });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(15 * 60);
  });

  it('refuses even the right password once the limit is reached', async () => {
    const app = await loadApp({ AUTH_RATE_LIMIT_MAX: '2' });
    await createUser(wrong.email);
    await attempt(app).expect(401);
    await attempt(app).expect(401);

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: wrong.email, password: PASSWORD });

    expect(response.status).toBe(429);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(await prisma.session.count()).toBe(0);
  });

  it('counts login and register against one budget and creates nothing when blocked', async () => {
    const app = await loadApp({ AUTH_RATE_LIMIT_MAX: '2' });
    const register = (email: string) =>
      request(app).post('/api/auth/register').send({ email, password: PASSWORD, firstName: 'New' });

    await attempt(app).expect(401);
    await register('first@example.com').expect(201);
    const blocked = await register('second@example.com');

    expect(blocked.status).toBe(429);
    expect(await prisma.user.count()).toBe(1);
  });

  it('does not limit the rest of the API', async () => {
    const app = await loadApp({ AUTH_RATE_LIMIT_MAX: '1' });
    await attempt(app).expect(401);
    await attempt(app).expect(429);

    await request(app).get('/api/auth/me').expect(200);
    await request(app).post('/api/auth/logout').expect(204);
    await request(app).get('/api/books').expect(200);
    await request(app).get('/api/health').expect(200);
  });
});

describe('trust proxy', () => {
  const wrong = { email: 'reader@example.com', password: 'not-the-password' };
  const attemptFrom = (app: Express, forwardedFor: string) =>
    request(app).post('/api/auth/login').set('X-Forwarded-For', forwardedFor).send(wrong);

  it('ignores X-Forwarded-For when no proxy is configured, so a client cannot dodge the limit', async () => {
    // express-rate-limit reports the unexpected header on stderr; that is the point.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = await loadApp({ AUTH_RATE_LIMIT_MAX: '2', TRUST_PROXY: '0' });

    await attemptFrom(app, '198.51.100.1').expect(401);
    await attemptFrom(app, '198.51.100.2').expect(401);

    await attemptFrom(app, '198.51.100.3').expect(429);
  });

  it('gives each client behind one trusted proxy its own budget', async () => {
    const app = await loadApp({ AUTH_RATE_LIMIT_MAX: '2', TRUST_PROXY: '1' });

    await attemptFrom(app, '198.51.100.1').expect(401);
    await attemptFrom(app, '198.51.100.1').expect(401);

    await attemptFrom(app, '198.51.100.1').expect(429);
    await attemptFrom(app, '203.0.113.9').expect(401);
  });

  it('believes only the address the trusted proxy added, not ones the client wrote before it', async () => {
    const app = await loadApp({ AUTH_RATE_LIMIT_MAX: '2', TRUST_PROXY: '1' });

    // The proxy appends the real client address; everything to its left is client-supplied.
    await attemptFrom(app, '10.0.0.1, 198.51.100.1').expect(401);
    await attemptFrom(app, '10.0.0.2, 198.51.100.1').expect(401);

    await attemptFrom(app, '10.0.0.3, 198.51.100.1').expect(429);
  });
});
