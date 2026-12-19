import type { Page, Review, ReviewReply, User } from '@book-library/shared';
import type { z } from 'zod';
import type {
  replyInputSchema,
  reviewInputSchema,
  reviewListQuerySchema,
} from '@book-library/shared';
import { prisma } from '../../db.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { retryOnConflict } from '../../lib/retry-on-conflict.js';
import { emptyToNull } from '../../lib/text.js';
import { canSeeBook } from '../books/books.policy.js';

const replyInclude = {
  user: { select: { id: true, name: true } },
} satisfies Prisma.ReviewReplyInclude;

type ReplyRecord = Prisma.ReviewReplyGetPayload<{ include: typeof replyInclude }>;

/**
 * A review always travels with its whole thread. Threads here are short, so
 * loading them inline saves the client a request per review; a busy site would
 * page replies separately.
 */
export const reviewInclude = {
  user: { select: { id: true, name: true } },
  replies: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: replyInclude },
} satisfies Prisma.ReviewInclude;

type ReviewRecord = Prisma.ReviewGetPayload<{ include: typeof reviewInclude }>;

/** A review can be removed by the person who wrote it, or by an admin moderating. */
export function canDeleteReview(viewer: User | undefined, authorId: string): boolean {
  if (!viewer) return false;
  return viewer.role === 'ADMIN' || viewer.id === authorId;
}

function toReply(record: ReplyRecord, viewer: User | undefined): ReviewReply {
  return {
    id: record.id,
    body: record.body,
    author: record.user,
    createdAt: record.createdAt.toISOString(),
    // Same rule as for reviews: the author, or an admin moderating.
    permissions: { canDelete: canDeleteReview(viewer, record.userId) },
  };
}

export function toReview(record: ReviewRecord, viewer: User | undefined): Review {
  return {
    id: record.id,
    rating: record.rating,
    body: record.body,
    author: record.user,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    permissions: { canDelete: canDeleteReview(viewer, record.userId) },
    replies: record.replies.map((reply) => toReply(reply, viewer)),
  };
}

export interface RatingStats {
  /** Mean rating to one decimal place, or null when nobody has reviewed the book. */
  averageRating: number | null;
  reviewCount: number;
}

export const NO_RATINGS: RatingStats = { averageRating: null, reviewCount: 0 };

/**
 * Average and count for a set of books in one grouped query, so a page of 24
 * books costs one extra query rather than 24.
 *
 * The figures are computed when read instead of being stored on the book. That
 * keeps them correct by construction (there is no counter to drift) at the cost
 * of an aggregate per page, which is cheap at this size with the index on
 * `book_id`. A much larger catalogue would store them and update on write.
 */
export async function getRatingStats(bookIds: string[]): Promise<Map<string, RatingStats>> {
  if (bookIds.length === 0) return new Map();

  const groups = await prisma.review.groupBy({
    by: ['bookId'],
    where: { bookId: { in: bookIds } },
    _avg: { rating: true },
    _count: { _all: true },
  });

  return new Map(
    groups.map((group) => [
      group.bookId,
      {
        averageRating: group._avg.rating === null ? null : Math.round(group._avg.rating * 10) / 10,
        reviewCount: group._count._all,
      },
    ]),
  );
}

/**
 * Reviews hang off a book, so they follow its visibility. A book the viewer may
 * not see (someone else's pending or rejected submission) is a 404 here, exactly
 * as it is on the book endpoint, so reviews cannot be used to probe for it.
 *
 * Writing a review or a reply is further limited to approved books: a
 * submission that is not public yet should not collect public ratings, even
 * from its own submitter or a moderator who can see it.
 */
async function assertBookAccess(
  bookId: string,
  viewer: User | undefined,
  mode: 'read' | 'write',
): Promise<void> {
  const book = await prisma.book.findUnique({
    where: { id: bookId },
    select: { createdById: true, status: true },
  });
  if (!book || !canSeeBook(viewer, book)) throw notFound('Book');
  if (mode === 'write' && book.status !== 'APPROVED') {
    throw forbidden('Only approved books can be reviewed.');
  }
}

export async function listReviews(
  bookId: string,
  query: z.output<typeof reviewListQuerySchema>,
  viewer: User | undefined,
): Promise<Page<Review>> {
  await assertBookAccess(bookId, viewer, 'read');
  const offset = decodeCursor(query.cursor);

  const [records, total] = await Promise.all([
    prisma.review.findMany({
      where: { bookId },
      include: reviewInclude,
      // Most recently written or edited first; id breaks ties so paging is stable.
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip: offset,
      take: query.limit + 1,
    }),
    prisma.review.count({ where: { bookId } }),
  ]);

  return {
    items: records.slice(0, query.limit).map((record) => toReview(record, viewer)),
    nextCursor: records.length > query.limit ? encodeCursor(offset + query.limit) : null,
    total,
  };
}

/**
 * Creates the viewer's review of a book, or replaces it if they already wrote
 * one. The unique index on (user, book) is what guarantees one review each:
 * two simultaneous submissions end as one row, not two.
 */
export async function saveMyReview(
  bookId: string,
  input: z.output<typeof reviewInputSchema>,
  viewer: User,
): Promise<Review> {
  await assertBookAccess(bookId, viewer, 'write');

  const fields = { rating: input.rating, body: emptyToNull(input.body) };
  const record = await retryOnConflict(() =>
    prisma.review.upsert({
      where: { userId_bookId: { userId: viewer.id, bookId } },
      update: fields,
      create: { ...fields, userId: viewer.id, bookId },
      include: reviewInclude,
    }),
  );
  return toReview(record, viewer);
}

export async function deleteReview(bookId: string, reviewId: string, viewer: User): Promise<void> {
  await assertBookAccess(bookId, viewer, 'read');
  // Matching on the book as well means a review id cannot be deleted through
  // another book's URL.
  const review = await prisma.review.findFirst({
    where: { id: reviewId, bookId },
    select: { userId: true },
  });
  if (!review) throw notFound('Review');
  if (!canDeleteReview(viewer, review.userId)) {
    throw forbidden('You can only delete your own review.');
  }
  // Counted, so the slower of two simultaneous deletes is a 404, not an error.
  const { count } = await prisma.review.deleteMany({ where: { id: reviewId } });
  if (count === 0) throw notFound('Review');
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

/** Confirms the review exists and belongs to the book named in the URL. */
async function assertReviewOnBook(bookId: string, reviewId: string): Promise<void> {
  const review = await prisma.review.findFirst({
    where: { id: reviewId, bookId },
    select: { id: true },
  });
  if (!review) throw notFound('Review');
}

/** Any signed-in user may reply, including the review's author and the book's owner. */
export async function addReply(
  bookId: string,
  reviewId: string,
  input: z.output<typeof replyInputSchema>,
  viewer: User,
): Promise<ReviewReply> {
  await assertBookAccess(bookId, viewer, 'write');
  await assertReviewOnBook(bookId, reviewId);
  const record = await prisma.reviewReply.create({
    data: { reviewId, userId: viewer.id, body: input.body },
    include: replyInclude,
  });
  return toReply(record, viewer);
}

export async function deleteReply(
  bookId: string,
  reviewId: string,
  replyId: string,
  viewer: User,
): Promise<void> {
  await assertBookAccess(bookId, viewer, 'read');
  // The whole path must line up, so a reply cannot be deleted through another
  // review's or another book's URL.
  const reply = await prisma.reviewReply.findFirst({
    where: { id: replyId, reviewId, review: { bookId } },
    select: { userId: true },
  });
  if (!reply) throw notFound('Reply');
  if (!canDeleteReview(viewer, reply.userId)) {
    throw forbidden('You can only delete your own reply.');
  }
  const { count } = await prisma.reviewReply.deleteMany({ where: { id: replyId } });
  if (count === 0) throw notFound('Reply');
}
