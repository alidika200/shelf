import { bookInputSchema, bookListQuerySchema } from '@book-library/shared';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { notFound, unauthenticated } from '../../lib/errors.js';
import { parseWith } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import {
  createBook,
  deleteBook,
  getBook,
  listBooks,
  setFavourite,
  updateBook,
} from './books.service.js';

export const booksRouter = Router();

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

booksRouter.get('/', async (req, res) => {
  const query = parseWith(bookListQuerySchema, req.query);
  res.json(await listBooks(query, req.user));
});

booksRouter.get('/:id', async (req, res) => {
  res.json(await getBook(bookId(req), req.user));
});

booksRouter.post('/', requireAuth, async (req, res) => {
  const input = parseWith(bookInputSchema, req.body);
  res.status(201).json(await createBook(input, viewer(req)));
});

booksRouter.put('/:id', requireAuth, async (req, res) => {
  const id = bookId(req);
  const input = parseWith(bookInputSchema, req.body);
  res.json(await updateBook(id, input, viewer(req)));
});

booksRouter.delete('/:id', requireAuth, async (req, res) => {
  await deleteBook(bookId(req), viewer(req));
  res.status(204).end();
});

// PUT and DELETE rather than a single "toggle" POST: each names the state the
// client wants, so both are safe to repeat.
booksRouter.put('/:id/favourite', requireAuth, async (req, res) => {
  res.json(await setFavourite(bookId(req), viewer(req), true));
});

booksRouter.delete('/:id/favourite', requireAuth, async (req, res) => {
  res.json(await setFavourite(bookId(req), viewer(req), false));
});
