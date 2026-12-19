import { bookCollectionsInputSchema, collectionInputSchema } from '@book-library/shared';
import { Router, type Request } from 'express';
import { idParam, signedInUser } from '../../lib/request.js';
import { parseWith } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import {
  createCollection,
  deleteCollection,
  listCollections,
  renameCollection,
  setBookCollections,
} from './collections.service.js';

/** Mounted at `/api/collections`: the viewer's own, so every route needs a session. */
export const collectionsRouter = Router();
collectionsRouter.use(requireAuth);

collectionsRouter.get('/', async (req, res) => {
  res.json({ items: await listCollections(signedInUser(req)) });
});

collectionsRouter.post('/', async (req, res) => {
  const { name } = parseWith(collectionInputSchema, req.body);
  res.status(201).json(await createCollection(name, signedInUser(req)));
});

collectionsRouter.put('/:id', async (req, res) => {
  const id = idParam(req, 'Collection');
  const { name } = parseWith(collectionInputSchema, req.body);
  res.json(await renameCollection(id, name, signedInUser(req)));
});

collectionsRouter.delete('/:id', async (req, res) => {
  await deleteCollection(idParam(req, 'Collection'), signedInUser(req));
  res.status(204).end();
});

/** Mounted at `/api/books/:id/collections`; `mergeParams` exposes the book id. */
export const bookCollectionsRouter = Router({ mergeParams: true });

bookCollectionsRouter.put('/', requireAuth, async (req: Request, res) => {
  const id = idParam(req, 'Book');
  const { collectionIds } = parseWith(bookCollectionsInputSchema, req.body);
  res.json(await setBookCollections(id, collectionIds, signedInUser(req)));
});
