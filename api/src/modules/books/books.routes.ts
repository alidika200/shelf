import {
  bookInputSchema,
  bookListQuerySchema,
  rejectBookSchema,
  similarBooksQuerySchema,
} from '@book-library/shared';
import { Router } from 'express';
import { idParam, signedInUser } from '../../lib/request.js';
import { parseWith } from '../../lib/validate.js';
import { emptyToNull } from '../../lib/text.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { getBook } from './books.loader.js';
import { findSimilarBooks, listBooks } from './books.search.js';
import { createBook, deleteBook, reviewBook, setFavourite, updateBook } from './books.service.js';

export const booksRouter = Router();

booksRouter.get('/', async (req, res) => {
  const query = parseWith(bookListQuerySchema, req.query);
  res.json(await listBooks(query, req.user));
});

// Declared before `/:id`, which would otherwise take "similar" for an id.
booksRouter.get('/similar', requireAuth, async (req, res) => {
  const query = parseWith(similarBooksQuerySchema, req.query);
  res.json({ items: await findSimilarBooks(query, signedInUser(req)) });
});

booksRouter.get('/:id', async (req, res) => {
  res.json(await getBook(idParam(req, 'Book'), req.user));
});

booksRouter.post('/', requireAuth, async (req, res) => {
  const input = parseWith(bookInputSchema, req.body);
  res.status(201).json(await createBook(input, signedInUser(req)));
});

booksRouter.put('/:id', requireAuth, async (req, res) => {
  const id = idParam(req, 'Book');
  const input = parseWith(bookInputSchema, req.body);
  res.json(await updateBook(id, input, signedInUser(req)));
});

booksRouter.delete('/:id', requireAuth, async (req, res) => {
  await deleteBook(idParam(req, 'Book'), signedInUser(req));
  res.status(204).end();
});

// Review actions. Each names the outcome rather than toggling, so a repeated
// request is harmless. The role check runs before the book is looked up, so a
// user who may not review learns nothing about which ids exist.
const requireModerator = requireRole('VOLUNTEER', 'ADMIN');

booksRouter.post('/:id/approve', requireModerator, async (req, res) => {
  res.json(await reviewBook(idParam(req, 'Book'), signedInUser(req), { status: 'APPROVED' }));
});

booksRouter.post('/:id/reject', requireModerator, async (req, res) => {
  const id = idParam(req, 'Book');
  // A reject button with no form sends no body at all; treat that as "no reason".
  const { reason } = parseWith(rejectBookSchema, req.body ?? {});
  res.json(
    await reviewBook(id, signedInUser(req), { status: 'REJECTED', reason: emptyToNull(reason) }),
  );
});

// PUT and DELETE rather than a single "toggle" POST: each names the state the
// client wants, so both are safe to repeat.
booksRouter.put('/:id/favourite', requireAuth, async (req, res) => {
  res.json(await setFavourite(idParam(req, 'Book'), signedInUser(req), true));
});

booksRouter.delete('/:id/favourite', requireAuth, async (req, res) => {
  res.json(await setFavourite(idParam(req, 'Book'), signedInUser(req), false));
});
