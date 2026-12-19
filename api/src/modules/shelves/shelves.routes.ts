import { shelfInputSchema } from '@book-library/shared';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { notFound, unauthenticated } from '../../lib/errors.js';
import { parseWith } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { getShelfCounts, setShelf } from './shelves.service.js';

const uuid = z.uuid();

/** A malformed id cannot name an existing book, so it is a 404, not a 400. */
function bookId(req: Request): string {
  const parsed = uuid.safeParse(req.params.id);
  if (!parsed.success) throw notFound('Book');
  return parsed.data;
}

/** `requireAuth` has already run; this narrows the type for the compiler. */
function viewer(req: Request) {
  if (!req.user) throw unauthenticated();
  return req.user;
}

/** Mounted at `/api/books/:id/shelf`; `mergeParams` exposes the book id. */
export const bookShelfRouter = Router({ mergeParams: true });

// Shelves are personal, so every route here needs a session.
bookShelfRouter.use(requireAuth);

// PUT and DELETE rather than a "toggle" or "move" POST: each names the state
// the client wants, so both are safe to repeat, as with favourites.
bookShelfRouter.put('/', async (req, res) => {
  const id = bookId(req);
  const { shelf } = parseWith(shelfInputSchema, req.body);
  res.json(await setShelf(id, viewer(req), shelf));
});

bookShelfRouter.delete('/', async (req, res) => {
  res.json(await setShelf(bookId(req), viewer(req), null));
});

/** Mounted at `/api/shelves`: the viewer's own shelves as a whole. */
export const shelvesRouter = Router();

shelvesRouter.get('/', requireAuth, async (req, res) => {
  res.json(await getShelfCounts(viewer(req)));
});
