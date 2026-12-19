import { replyInputSchema, reviewInputSchema, reviewListQuerySchema } from '@book-library/shared';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { notFound, unauthenticated } from '../../lib/errors.js';
import { parseWith } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import {
  addReply,
  deleteReply,
  deleteReview,
  listReviews,
  saveMyReview,
} from './reviews.service.js';

/** Mounted at `/api/books/:id/reviews`; `mergeParams` exposes the book id. */
export const reviewsRouter = Router({ mergeParams: true });

const uuid = z.uuid();

/** A malformed id cannot name an existing record, so it is a 404, not a 400. */
function idParam(req: Request, name: string, what: string): string {
  const parsed = uuid.safeParse(req.params[name]);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}

/** `requireAuth` has already run; this narrows the type for the compiler. */
function viewer(req: Request) {
  if (!req.user) throw unauthenticated();
  return req.user;
}

reviewsRouter.get('/', async (req, res) => {
  const query = parseWith(reviewListQuerySchema, req.query);
  res.json(await listReviews(idParam(req, 'id', 'Book'), query, req.user));
});

// "mine" rather than a review id: each user has at most one review per book,
// and PUT makes submitting twice replace it instead of failing.
reviewsRouter.put('/mine', requireAuth, async (req, res) => {
  const bookId = idParam(req, 'id', 'Book');
  const input = parseWith(reviewInputSchema, req.body);
  res.json(await saveMyReview(bookId, input, viewer(req)));
});

reviewsRouter.delete('/:reviewId', requireAuth, async (req, res) => {
  await deleteReview(idParam(req, 'id', 'Book'), idParam(req, 'reviewId', 'Review'), viewer(req));
  res.status(204).end();
});

reviewsRouter.post('/:reviewId/replies', requireAuth, async (req, res) => {
  const bookId = idParam(req, 'id', 'Book');
  const reviewId = idParam(req, 'reviewId', 'Review');
  const input = parseWith(replyInputSchema, req.body);
  res.status(201).json(await addReply(bookId, reviewId, input, viewer(req)));
});

reviewsRouter.delete('/:reviewId/replies/:replyId', requireAuth, async (req, res) => {
  await deleteReply(
    idParam(req, 'id', 'Book'),
    idParam(req, 'reviewId', 'Review'),
    idParam(req, 'replyId', 'Reply'),
    viewer(req),
  );
  res.status(204).end();
});
