import { z } from 'zod';

/**
 * Every environment variable the API reads, validated once at startup so a
 * misconfigured deployment fails immediately with a readable message instead
 * of at the first request that needs the value.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /** Comma-separated origins allowed to make state-changing requests. */
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(7),
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  /** Number of reverse proxies in front of the API (0 when run directly). */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /** Login and register attempts allowed per client per 15 minutes. */
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  /**
   * Whether the session cookie is HTTPS-only. Defaults to on in production.
   * The local Docker stack turns it off because it is served over plain HTTP.
   */
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  /** Load the seed library at startup when the database has no books. */
  SEED_ON_START: z.enum(['true', 'false']).default('false'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues
    .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${problems}`);
}

const env = parsed.data;
const isProduction = env.NODE_ENV === 'production';
const cookieSecure = env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProduction;

export const config = {
  env: env.NODE_ENV,
  isProduction,
  isTest: env.NODE_ENV === 'test',
  port: env.PORT,
  databaseUrl: env.DATABASE_URL,
  allowedOrigins: env.WEB_ORIGIN.split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean),
  session: {
    // The __Host- prefix makes browsers refuse the cookie unless it is Secure,
    // has Path=/ and no Domain, so a subdomain cannot overwrite it. It needs
    // HTTPS, so plain-HTTP setups use an unprefixed name.
    cookieName: cookieSecure ? '__Host-session' : 'session',
    cookieSecure,
    ttlMs: env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
  },
  bcryptCost: env.BCRYPT_COST,
  trustProxy: env.TRUST_PROXY,
  authRateLimitMax: env.AUTH_RATE_LIMIT_MAX,
  seedOnStart: env.SEED_ON_START === 'true',
} as const;
