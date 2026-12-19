import type {
  Book,
  BookListQuery,
  BookSort,
  FavouriteResponse,
  Page,
  User,
} from '@book-library/shared';
import type { z } from 'zod';
import type { bookInputSchema } from '@book-library/shared';
import { prisma, type TransactionClient } from '../../db.js';
import { Prisma } from '../../generated/prisma/client.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { forbidden, notFound, unauthenticated, validationError } from '../../lib/errors.js';
import { emptyToNull, nameKey, normaliseName, toPrefixTsQuery } from '../../lib/text.js';
import {
  getRatingStats,
  NO_RATINGS,
  reviewInclude,
  toReview,
  type RatingStats,
} from '../reviews/reviews.service.js';

type ParsedBookInput = z.output<typeof bookInputSchema>;

/** A well-formed id that belongs to no user, so a guest matches no favourite rows. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/**
 * Everything a book response needs, loaded in one query. The favourites
 * relation is narrowed to the viewer's own row: the question is only "has this
 * viewer favourited it?", and other users' favourites are never loaded.
 */
function bookInclude(viewer: User | undefined) {
  return {
    authors: { orderBy: { position: 'asc' }, include: { author: true } },
    genres: { include: { genre: true } },
    createdBy: { select: { id: true, name: true } },
    favourites: { where: { userId: viewer?.id ?? NOBODY }, select: { userId: true } },
    // Same narrowing: at most the viewer's own review of this book.
    reviews: { where: { userId: viewer?.id ?? NOBODY }, include: reviewInclude },
  } satisfies Prisma.BookInclude;
}

type BookRecord = Prisma.BookGetPayload<{ include: ReturnType<typeof bookInclude> }>;

/**
 * The one place the edit/delete rule is written: admins manage every book,
 * users manage the books they created. The result is also sent to the client
 * as `permissions`, so the UI never re-implements the rule.
 */
export function canManageBook(viewer: User | undefined, createdById: string): boolean {
  if (!viewer) return false;
  return viewer.role === 'ADMIN' || viewer.id === createdById;
}

function toBook(
  record: BookRecord,
  viewer: User | undefined,
  stats: RatingStats = NO_RATINGS,
): Book {
  const myReview = record.reviews[0];
  const canManage = canManageBook(viewer, record.createdById);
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
    permissions: { canEdit: canManage, canDelete: canManage },
    isFavourite: record.favourites.length > 0,
    averageRating: stats.averageRating,
    reviewCount: stats.reviewCount,
    myReview: myReview ? toReview(myReview, viewer) : null,
  };
}

// ---------------------------------------------------------------------------
// Listing, search and filters
// ---------------------------------------------------------------------------

/**
 * Matches a book when EITHER reading of the search text hits:
 *  - `websearch_to_tsquery('english', q)`: stemmed, so "wizards" finds "wizard";
 *  - the 'simple' prefix query: exact words, the last one partial, so "harr"
 *    finds "Harry" and author names are matched as typed.
 * `||` on two tsquery values is a logical OR.
 */
function searchQuerySql(q: string, prefixQuery: string): Prisma.Sql {
  return Prisma.sql`(websearch_to_tsquery('english', ${q}) || to_tsquery('simple', ${prefixQuery}))`;
}

function orderBySql(sort: BookSort, tsQuery: Prisma.Sql | null): Prisma.Sql {
  // Every ordering ends with the unique id, so the order is total and offset
  // pagination never shuffles rows that tie on the main sort value.
  switch (sort) {
    case 'relevance':
      return tsQuery
        ? Prisma.sql`ts_rank(b.search_vector, ${tsQuery}) DESC, b.id ASC`
        : Prisma.sql`b.created_at DESC, b.id ASC`;
    case 'title':
      return Prisma.sql`lower(b.title) ASC, b.id ASC`;
    case 'year':
      return Prisma.sql`b.published_year DESC NULLS LAST, b.id ASC`;
    case 'rating':
      // Best average first, more reviews breaking ties, unreviewed books last.
      // Correlated subqueries are fine for a few hundred books; a large
      // catalogue would sort on stored aggregates instead.
      return Prisma.sql`
        (SELECT avg(r.rating) FROM reviews r WHERE r.book_id = b.id) DESC NULLS LAST,
        (SELECT count(*) FROM reviews r WHERE r.book_id = b.id) DESC,
        b.id ASC`;
    case 'newest':
      return Prisma.sql`b.created_at DESC, b.id ASC`;
  }
}

export async function listBooks(
  query: BookListQuery,
  viewer: User | undefined,
): Promise<Page<Book>> {
  // Both filters are about "me", so they mean nothing for a guest.
  if ((query.mine || query.favourites) && !viewer) throw unauthenticated();

  const offset = decodeCursor(query.cursor);
  const prefixQuery = query.q ? toPrefixTsQuery(query.q) : null;
  const tsQuery = query.q && prefixQuery ? searchQuerySql(query.q, prefixQuery) : null;

  // The search column is a PostgreSQL tsvector, which the Prisma query builder
  // cannot filter on, so the list of matching ids is selected with SQL. Every
  // value is passed as a bound parameter; nothing is concatenated into the text.
  const conditions: Prisma.Sql[] = [];
  if (tsQuery) conditions.push(Prisma.sql`b.search_vector @@ ${tsQuery}`);
  if (query.genres?.length) {
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM book_genres bg JOIN genres g ON g.id = bg.genre_id
      WHERE bg.book_id = b.id AND g.slug = ANY(${query.genres}::text[]))`);
  }
  if (query.authorId) {
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM book_authors ba
      WHERE ba.book_id = b.id AND ba.author_id = ${query.authorId}::uuid)`);
  }
  if (query.yearFrom !== undefined) {
    conditions.push(Prisma.sql`b.published_year >= ${query.yearFrom}`);
  }
  if (query.yearTo !== undefined) {
    conditions.push(Prisma.sql`b.published_year <= ${query.yearTo}`);
  }
  if (query.mine && viewer) {
    conditions.push(Prisma.sql`b.created_by_id = ${viewer.id}::uuid`);
  }

  if (query.favourites && viewer) {
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM favourites f
      WHERE f.book_id = b.id AND f.user_id = ${viewer.id}::uuid)`);
  }

  const where = conditions.length
    ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
    : Prisma.empty;
  const sort: BookSort = query.sort ?? (tsQuery ? 'relevance' : 'newest');

  // One extra row tells us whether another page exists without a second query.
  const [rows, totals] = await Promise.all([
    prisma.$queryRaw<{ id: string }[]>`
      SELECT b.id FROM books b ${where}
      ORDER BY ${orderBySql(sort, tsQuery)}
      LIMIT ${query.limit + 1} OFFSET ${offset}`,
    prisma.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM books b ${where}`,
  ]);

  const pageIds = rows.slice(0, query.limit).map((row) => row.id);
  const records = await prisma.book.findMany({
    where: { id: { in: pageIds } },
    include: bookInclude(viewer),
  });
  const stats = await getRatingStats(pageIds);
  // `IN (...)` returns rows in no particular order; restore the ranked order.
  const byId = new Map(records.map((record) => [record.id, record]));
  const items = pageIds.flatMap((id) => {
    const record = byId.get(id);
    return record ? [toBook(record, viewer, stats.get(id))] : [];
  });

  return {
    items,
    nextCursor: rows.length > query.limit ? encodeCursor(offset + query.limit) : null,
    total: totals[0]?.total ?? 0,
  };
}

export async function getBook(id: string, viewer: User | undefined): Promise<Book> {
  const record = await prisma.book.findUnique({ where: { id }, include: bookInclude(viewer) });
  if (!record) throw notFound('Book');
  return toBook(record, viewer, (await getRatingStats([record.id])).get(record.id));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Turns the submitted author names into author rows, creating the ones that do
 * not exist yet. Matching is on `nameKey`, so a name that differs from an
 * existing author only by case or spacing reuses that author.
 *
 * The upsert relies on the unique index on `name_key`: if two requests add the
 * same new author at once, one creates the row and the other finds it.
 */
async function resolveAuthors(
  tx: TransactionClient,
  names: string[],
): Promise<{ id: string; name: string }[]> {
  const unique = new Map<string, string>();
  for (const raw of names) {
    const name = normaliseName(raw);
    if (!unique.has(nameKey(name))) unique.set(nameKey(name), name);
  }

  const authors: { id: string; name: string }[] = [];
  for (const [key, name] of unique) {
    // `update: {}` keeps the existing spelling; the first one entered wins.
    authors.push(
      await tx.author.upsert({
        where: { nameKey: key },
        update: {},
        create: { name, nameKey: key },
      }),
    );
  }
  return authors;
}

async function assertGenresExist(tx: TransactionClient, genreIds: string[]): Promise<void> {
  const found = await tx.genre.findMany({ where: { id: { in: genreIds } }, select: { id: true } });
  const known = new Set(found.map((genre) => genre.id));
  const details = genreIds.flatMap((id, index) =>
    known.has(id) ? [] : [{ path: `genreIds.${index}`, message: 'Unknown genre' }],
  );
  if (details.length) throw validationError(details);
}

/**
 * Builds the column values and relation rows for a create or a full update.
 *
 * `authorNames` is a copy of the linked authors' names that feeds the generated
 * search column. It is computed here, from the same author list that is written
 * to `book_authors` in the same transaction, so the two cannot disagree.
 */
async function prepareBookData(tx: TransactionClient, input: ParsedBookInput) {
  const genreIds = [...new Set(input.genreIds)];
  await assertGenresExist(tx, genreIds);
  const authors = await resolveAuthors(tx, input.authors);

  return {
    fields: {
      title: input.title,
      description: emptyToNull(input.description),
      coverUrl: emptyToNull(input.coverUrl),
      publishedYear: input.publishedYear ?? null,
      authorNames: authors.map((author) => author.name).join(', '),
    },
    authorLinks: authors.map((author, position) => ({ authorId: author.id, position })),
    genreLinks: genreIds.map((genreId) => ({ genreId })),
  };
}

export async function createBook(input: ParsedBookInput, viewer: User): Promise<Book> {
  const record = await prisma.$transaction(async (tx) => {
    const { fields, authorLinks, genreLinks } = await prepareBookData(tx, input);
    return tx.book.create({
      data: {
        ...fields,
        createdById: viewer.id,
        authors: { create: authorLinks },
        genres: { create: genreLinks },
      },
      include: bookInclude(viewer),
    });
  });
  return toBook(record, viewer, (await getRatingStats([record.id])).get(record.id));
}

/** Loads the book's owner and enforces the edit/delete rule, inside the caller's transaction. */
async function assertCanManage(tx: TransactionClient, id: string, viewer: User): Promise<void> {
  const existing = await tx.book.findUnique({ where: { id }, select: { createdById: true } });
  if (!existing) throw notFound('Book');
  if (!canManageBook(viewer, existing.createdById)) {
    throw forbidden('You can only change books you added.');
  }
}

export async function updateBook(id: string, input: ParsedBookInput, viewer: User): Promise<Book> {
  const record = await prisma.$transaction(async (tx) => {
    await assertCanManage(tx, id, viewer);
    const { fields, authorLinks, genreLinks } = await prepareBookData(tx, input);
    return tx.book.update({
      where: { id },
      data: {
        ...fields,
        // PUT replaces the whole book, so both link sets are rebuilt.
        authors: { deleteMany: {}, create: authorLinks },
        genres: { deleteMany: {}, create: genreLinks },
      },
      include: bookInclude(viewer),
    });
  });
  return toBook(record, viewer, (await getRatingStats([record.id])).get(record.id));
}

export async function deleteBook(id: string, viewer: User): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await assertCanManage(tx, id, viewer);
    // Link rows go with the book (ON DELETE CASCADE). Authors are kept even if
    // this was their last book; they stay available as suggestions.
    await tx.book.delete({ where: { id } });
  });
}

// ---------------------------------------------------------------------------
// Favourites
// ---------------------------------------------------------------------------

/**
 * Sets whether `viewer` has favourited a book. The caller states the result it
 * wants rather than asking to toggle, so repeating a request (a double click, a
 * retry after a timeout) leaves the same state instead of flipping it back.
 */
export async function setFavourite(
  bookId: string,
  viewer: User,
  isFavourite: boolean,
): Promise<FavouriteResponse> {
  const book = await prisma.book.findUnique({ where: { id: bookId }, select: { id: true } });
  if (!book) throw notFound('Book');

  const key = { userId_bookId: { userId: viewer.id, bookId } };
  if (isFavourite) {
    await prisma.favourite.upsert({
      where: key,
      update: {},
      create: { userId: viewer.id, bookId },
    });
  } else {
    await prisma.favourite.deleteMany({ where: { userId: viewer.id, bookId } });
  }
  return { isFavourite };
}
