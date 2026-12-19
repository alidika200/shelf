import type { Book, ListResponse } from '@book-library/shared';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { getRecommendations, getRelatedBooks } from './recommendations.service.js';

/** Mounted at `/api/books/:id/related`; `mergeParams` exposes the book id. */
export const relatedBooksRouter = Router({ mergeParams: true });

relatedBooksRouter.get('/', async (req: Request, res) => {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw notFound('Book');
  const body: ListResponse<Book> = { items: await getRelatedBooks(id.data, req.user) };
  res.json(body);
});

/** Mounted at `/api/recommendations`. Open to guests, who get popular books. */
export const recommendationsRouter = Router();

recommendationsRouter.get('/', async (req, res) => {
  res.json(await getRecommendations(req.user));
});
