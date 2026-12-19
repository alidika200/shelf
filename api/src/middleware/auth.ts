import type { Role } from '@book-library/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { forbidden, unauthenticated } from '../lib/errors.js';
import { clearSessionCookie, readSessionCookie } from '../modules/auth/session.cookie.js';
import { findSessionUser } from '../modules/auth/session.service.js';

/**
 * Runs on every request. Attaches `req.user` when the session cookie is valid
 * and otherwise leaves the request anonymous; it never rejects, because most
 * read endpoints are public.
 */
export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = readSessionCookie(req);
  if (!token) return next();

  const session = await findSessionUser(token);
  if (session) {
    req.user = session.user;
    req.sessionTokenHash = session.tokenHash;
  } else {
    // Stale cookie: stop the browser sending it on every request.
    clearSessionCookie(res);
  }
  next();
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  next(req.user ? undefined : unauthenticated());
};

/** For endpoints restricted by role alone. Ownership checks live in services. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(unauthenticated());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}
