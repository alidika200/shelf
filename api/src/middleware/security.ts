import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { AppError, forbidden } from '../lib/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in depth. The session cookie is SameSite=Strict, which already
 * stops other sites from sending it. This check covers the remaining gap (old
 * browsers, same-site sibling domains): a browser always attaches `Origin` to
 * state-changing requests, so one that names a foreign origin is refused.
 *
 * Requests without an Origin header are allowed. They come from non-browser
 * clients (curl, tests, server-to-server), which hold no ambient cookies for a
 * victim and so cannot be used for CSRF.
 */
export const verifyOrigin: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.headers.origin;
  if (origin === undefined || config.allowedOrigins.includes(origin)) return next();

  next(forbidden('This request came from an origin that is not allowed.'));
};

/**
 * Responses depend on who is asking (each book carries the viewer's
 * permissions), so no shared cache may store them.
 */
export const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};

/** Slows down password guessing and bulk account creation. */
export const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.authRateLimitMax,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(new AppError('RATE_LIMITED', 'Too many attempts. Please try again in a few minutes.'));
  },
});
