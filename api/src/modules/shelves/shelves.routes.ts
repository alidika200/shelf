import { shelfInputSchema } from '@book-library/shared';
import { Router } from 'express';
import { idParam, signedInUser } from '../../lib/request.js';
import { parseWith } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { getShelfCounts, setShelf } from './shelves.service.js';

/** Mounted at `/api/books/:id/shelf`; `mergeParams` exposes the book id. */
export const bookShelfRouter = Router({ mergeParams: true });

// Shelves are personal, so every route here needs a session.
bookShelfRouter.use(requireAuth);

// PUT and DELETE rather than a "toggle" or "move" POST: each names the state
// the client wants, so both are safe to repeat, as with favourites.
bookShelfRouter.put('/', async (req, res) => {
  const id = idParam(req, 'Book');
  const { shelf } = parseWith(shelfInputSchema, req.body);
  res.json(await setShelf(id, signedInUser(req), shelf));
});

bookShelfRouter.delete('/', async (req, res) => {
  res.json(await setShelf(idParam(req, 'Book'), signedInUser(req), null));
});

/** Mounted at `/api/shelves`: the viewer's own shelves as a whole. */
export const shelvesRouter = Router();

shelvesRouter.get('/', requireAuth, async (req, res) => {
  res.json(await getShelfCounts(signedInUser(req)));
});
