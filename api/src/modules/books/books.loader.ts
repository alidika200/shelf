import type { Book, User } from '@book-library/shared';
import { prisma } from '../../db.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { notFound } from '../../lib/errors.js';
import {
  getRatingStats,
  NO_RATINGS,
  reviewInclude,
  toReview,
  type RatingStats,
} from '../reviews/reviews.service.js';
import { bookPermissions, canSeeBook, canSeeRejectionReason } from './books.policy.js';

/** A well-formed id that belongs to no user, so a guest matches no favourite rows. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/**
 * Everything a book response needs, loaded in one query. The favourites
 * relation is narrowed to the viewer's own row: the question is only "has this
 * viewer favourited it?", and other users' favourites are never loaded.
 */
export function bookInclude(viewer: User | undefined) {
  return {
    authors: { orderBy: { position: 'asc' }, include: { author: true } },
    genres: { include: { genre: true } },
    createdBy: { select: { id: true, name: true } },
    favourites: { where: { userId: viewer?.id ?? NOBODY }, select: { userId: true } },
    // Same narrowing: at most the viewer's own review of this book.
    reviews: { where: { userId: viewer?.id ?? NOBODY }, include: reviewInclude },
    // And at most the viewer's own shelf entry; shelves are private.
    // Collections hang off the shelf entry, so they come with it.
    shelfEntries: {
      where: { userId: viewer?.id ?? NOBODY },
      select: {
        shelf: true,
        collections: {
          select: { collection: { select: { id: true, name: true } } },
          orderBy: { collection: { nameKey: 'asc' } },
        },
      },
    },
  } satisfies Prisma.BookInclude;
}

type BookRecord = Prisma.BookGetPayload<{ include: ReturnType<typeof bookInclude> }>;

// The rules for who may see, edit, delete and review a book are in
// `books.policy.ts`. Nothing in this file compares roles or statuses itself.

export function toBook(
  record: BookRecord,
  viewer: User | undefined,
  stats: RatingStats = NO_RATINGS,
): Book {
  const myReview = record.reviews[0];
  return {
    id: record.id,
    title: record.title,
    description: record.description,
    coverUrl: record.coverUrl,
    publishedYear: record.publishedYear,
    authors: record.authors.map(({ author }) => ({ id: author.id, name: author.name })),
    genres: record.genres
      .map(({ genre }) => ({ id: genre.id, name: genre.name, slug: genre.slug }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    status: record.status,
    rejectionReason: canSeeRejectionReason(viewer, record) ? record.rejectionReason : null,
    permissions: bookPermissions(viewer, record),
    isFavourite: record.favourites.length > 0,
    averageRating: stats.averageRating,
    reviewCount: stats.reviewCount,
    myReview: myReview ? toReview(myReview, viewer) : null,
    myShelf: record.shelfEntries[0]?.shelf ?? null,
    myCollections: record.shelfEntries[0]?.collections.map(({ collection }) => collection) ?? [],
  };
}

/** Loads full books for ids chosen by a SQL query, keeping that query's order. */
export async function loadBooks(ids: string[], viewer: User | undefined): Promise<Book[]> {
  const [records, stats] = await Promise.all([
    prisma.book.findMany({ where: { id: { in: ids } }, include: bookInclude(viewer) }),
    getRatingStats(ids),
  ]);
  // `IN (...)` returns rows in no particular order; restore the ranked order.
  const byId = new Map(records.map((record) => [record.id, record]));
  return ids.flatMap((id) => {
    const record = byId.get(id);
    return record ? [toBook(record, viewer, stats.get(id))] : [];
  });
}

export async function getBook(id: string, viewer: User | undefined): Promise<Book> {
  const record = await prisma.book.findUnique({ where: { id }, include: bookInclude(viewer) });
  // A book the viewer may not see is reported exactly like a missing one.
  if (!record || !canSeeBook(viewer, record)) throw notFound('Book');
  return toBook(record, viewer, (await getRatingStats([record.id])).get(record.id));
}

/**
 * Throws 404 unless the book exists and `viewer` may see it. For endpoints
 * that act on something attached to a book (favourites, and anything added
 * later) without loading the book itself.
 */
export async function assertBookVisible(bookId: string, viewer: User | undefined): Promise<void> {
  const book = await prisma.book.findUnique({
    where: { id: bookId },
    select: { createdById: true, status: true },
  });
  if (!book || !canSeeBook(viewer, book)) throw notFound('Book');
}
