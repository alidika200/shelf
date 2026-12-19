import type { User } from '@book-library/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { notFound, unauthenticated } from './errors.js';

const uuid = z.uuid();

/**
 * A UUID from the path. A malformed id cannot name an existing record, so it is
 * a 404 for `what`, not a 400.
 */
export function idParam(req: Request, what: string, name = 'id'): string {
  const parsed = uuid.safeParse(req.params[name]);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}

/**
 * The signed-in user, for routes behind `requireAuth` or `requireRole`. The
 * middleware has already run; this narrows the type for the compiler.
 */
export function signedInUser(req: Request): User {
  if (!req.user) throw unauthenticated();
  return req.user;
}
