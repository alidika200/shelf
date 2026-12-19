import { replyInputSchema, reviewInputSchema, reviewListQuerySchema } from '@book-library/shared';
import { Router } from 'express';
import { idParam, signedInUser } from '../../lib/request.js';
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

reviewsRouter.get('/', async (req, res) => {
  const query = parseWith(reviewListQuerySchema, req.query);
  res.json(await listReviews(idParam(req, 'Book'), query, req.user));
});

// "mine" rather than a review id: each user has at most one review per book,
// and PUT makes submitting twice replace it instead of failing.
reviewsRouter.put('/mine', requireAuth, async (req, res) => {
  const bookId = idParam(req, 'Book');
  const input = parseWith(reviewInputSchema, req.body);
  res.json(await saveMyReview(bookId, input, signedInUser(req)));
});

reviewsRouter.delete('/:reviewId', requireAuth, async (req, res) => {
  await deleteReview(idParam(req, 'Book'), idParam(req, 'Review', 'reviewId'), signedInUser(req));
  res.status(204).end();
});

reviewsRouter.post('/:reviewId/replies', requireAuth, async (req, res) => {
  const bookId = idParam(req, 'Book');
  const reviewId = idParam(req, 'Review', 'reviewId');
  const input = parseWith(replyInputSchema, req.body);
  res.status(201).json(await addReply(bookId, reviewId, input, signedInUser(req)));
});

reviewsRouter.delete('/:reviewId/replies/:replyId', requireAuth, async (req, res) => {
  await deleteReply(
    idParam(req, 'Book'),
    idParam(req, 'Review', 'reviewId'),
    idParam(req, 'Reply', 'replyId'),
    signedInUser(req),
  );
  res.status(204).end();
});
