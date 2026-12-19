import { bookCollectionsInputSchema, collectionInputSchema } from '@book-library/shared';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { notFound, unauthenticated } from '../../lib/errors.js';
import { parseWith } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import {
  createCollection,
  deleteCollection,
  listCollections,
  renameCollection,
  setBookCollections,
} from './collections.service.js';

const uuid = z.uuid();

/** A malformed id cannot name an existing record, so it is a 404, not a 400. */
function idParam(req: Request, what: string): string {
  const parsed = uuid.safeParse(req.params.id);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}

/** `requireAuth` has already run; this narrows the type for the compiler. */
function viewer(req: Request) {
  if (!req.user) throw unauthenticated();
  return req.user;
}

/** Mounted at `/api/collections`: the viewer's own, so every route needs a session. */
export const collectionsRouter = Router();
collectionsRouter.use(requireAuth);

collectionsRouter.get('/', async (req, res) => {
  res.json({ items: await listCollections(viewer(req)) });
});

collectionsRouter.post('/', async (req, res) => {
  const { name } = parseWith(collectionInputSchema, req.body);
  res.status(201).json(await createCollection(name, viewer(req)));
});

collectionsRouter.put('/:id', async (req, res) => {
  const id = idParam(req, 'Collection');
  const { name } = parseWith(collectionInputSchema, req.body);
  res.json(await renameCollection(id, name, viewer(req)));
});

collectionsRouter.delete('/:id', async (req, res) => {
  await deleteCollection(idParam(req, 'Collection'), viewer(req));
  res.status(204).end();
});

/** Mounted at `/api/books/:id/collections`; `mergeParams` exposes the book id. */
export const bookCollectionsRouter = Router({ mergeParams: true });

bookCollectionsRouter.put('/', requireAuth, async (req: Request, res) => {
  const id = idParam(req, 'Book');
  const { collectionIds } = parseWith(bookCollectionsInputSchema, req.body);
  res.json(await setBookCollections(id, collectionIds, viewer(req)));
});
