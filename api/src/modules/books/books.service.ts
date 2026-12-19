import type {
  Book,
  BookListQuery,
  BookSort,
  BookStatus,
  FavouriteResponse,
  Page,
  SimilarBooksQuery,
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
import {
  bookPermissions,
  canSeeBook,
  canSeeRejectionReason,
  deleteRefusal,
  editRefusal,
  editResubmits,
  initialStatus,
  isModerator,
  visibleBooksSql,
} from './books.policy.js';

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

function toBook(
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

/**
 * Which approval states a list request covers, as SQL conditions on `b`.
 *
 * Visibility always applies. On top of it the default list is the public
 * catalogue, approved books only, and looks the same to every viewer, so a
 * moderator browsing the library does not see unreviewed submissions mixed in.
 * Other states are reached on purpose: `mine` lists the viewer's own books in
 * every state, and `status` alone is the review queue.
 */
function statusScopeSql(query: BookListQuery, viewer: User | undefined): Prisma.Sql[] {
  const scope = [visibleBooksSql(viewer)];
  const status: BookStatus | undefined = query.status ?? (query.mine ? undefined : 'APPROVED');
  if (status) scope.push(Prisma.sql`b.status = ${status}::"BookStatus"`);
  return scope;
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

export async function listBooks(
  query: BookListQuery,
  viewer: User | undefined,
): Promise<Page<Book>> {
  // These filters are about "me", so they mean nothing for a guest.
  if ((query.mine || query.favourites || query.shelf || query.collection) && !viewer) {
    throw unauthenticated();
  }
  // Choosing a status across everyone's books is the review queue. Within
  // `mine` anyone may use it: those are the viewer's own books.
  if (query.status && !query.mine) {
    if (!viewer) throw unauthenticated();
    if (!isModerator(viewer)) throw forbidden('Only volunteers and admins can filter by status.');
  }

  const offset = decodeCursor(query.cursor);
  const prefixQuery = query.q ? toPrefixTsQuery(query.q) : null;
  const tsQuery = query.q && prefixQuery ? searchQuerySql(query.q, prefixQuery) : null;

  // The search column is a PostgreSQL tsvector, which the Prisma query builder
  // cannot filter on, so the list of matching ids is selected with SQL. Every
  // value is passed as a bound parameter; nothing is concatenated into the text.
  const conditions: Prisma.Sql[] = statusScopeSql(query, viewer);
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

  if (query.shelf && viewer) {
    // `ANY` drops the shelf comparison: every book the viewer has shelved.
    const onShelf =
      query.shelf === 'ANY'
        ? Prisma.empty
        : Prisma.sql`AND s.shelf = ${query.shelf}::"ShelfStatus"`;
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM shelf_entries s
      WHERE s.book_id = b.id AND s.user_id = ${viewer.id}::uuid ${onShelf})`);
  }

  if (query.collection && viewer) {
    // Matching on the owner too means another reader's collection id finds nothing.
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM collection_books c
      WHERE c.book_id = b.id AND c.user_id = ${viewer.id}::uuid
        AND c.collection_id = ${query.collection}::uuid)`);
  }

  const where = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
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
  return {
    items: await loadBooks(pageIds, viewer),
    nextCursor: rows.length > query.limit ? encodeCursor(offset + query.limit) : null,
    total: totals[0]?.total ?? 0,
  };
}

const SIMILAR_LIMIT = 5;
/** How alike two whole titles must be, as a share of three-letter groups (0 to 1). */
const TITLE_THRESHOLD = 0.45;
/**
 * How closely the suggestion must match a run of words inside a longer title,
 * so "Frankenstein" finds "Frankenstein; or, The Modern Prometheus".
 */
const PHRASE_THRESHOLD = 0.65;
/** Shorter suggestions ("It", "The") occur inside far too many titles. */
const PHRASE_MIN_LENGTH = 4;

/**
 * Books whose title is close to the one being suggested, closest first. The
 * comparison tolerates typos and small differences ("The Hobbit", "Hobit").
 *
 * This is advice for the form, not a rule: creating a book never fails because
 * of it, since different works do share a title. It follows normal visibility,
 * so a user is not told about someone else's pending suggestion, while a
 * moderator comparing a submission sees every candidate.
 *
 * It compares against every title, which is quick for a few hundred books; a
 * large catalogue would add a trigram index.
 */
export async function findSimilarBooks(query: SimilarBooksQuery, viewer: User): Promise<Book[]> {
  const closeness = Prisma.sql`similarity(b.title, ${query.title})`;
  const insideTitle =
    query.title.length >= PHRASE_MIN_LENGTH
      ? Prisma.sql`OR strict_word_similarity(${query.title}, b.title) >= ${PHRASE_THRESHOLD}::real`
      : Prisma.empty;
  const notExcluded = query.excludeId
    ? Prisma.sql`AND b.id <> ${query.excludeId}::uuid`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT b.id FROM books b
    WHERE ${visibleBooksSql(viewer)} ${notExcluded}
      AND (${closeness} >= ${TITLE_THRESHOLD}::real ${insideTitle})
    ORDER BY ${closeness} DESC, b.id ASC
    LIMIT ${SIMILAR_LIMIT}`;
  return loadBooks(
    rows.map((row) => row.id),
    viewer,
  );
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

  // ON CONFLICT DO NOTHING: an existing author keeps its spelling, and a request
  // adding the same author at the same moment waits instead of failing. Sorted,
  // so two such requests take their locks in the same order and cannot deadlock.
  const keys = [...unique.keys()];
  await tx.author.createMany({
    data: keys.toSorted().map((key) => ({ name: unique.get(key)!, nameKey: key })),
    skipDuplicates: true,
  });

  // Back in the order the names were entered.
  const found = await tx.author.findMany({ where: { nameKey: { in: keys } } });
  const byKey = new Map(found.map((author) => [author.nameKey, author]));
  return keys.map((key) => byKey.get(key)!);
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
        ...reviewFields(initialStatus(viewer), viewer),
        authors: { create: authorLinks },
        genres: { create: genreLinks },
      },
      include: bookInclude(viewer),
    });
  });
  return toBook(record, viewer, (await getRatingStats([record.id])).get(record.id));
}

/**
 * The review columns for a book entering `status`. PENDING means "nobody has
 * decided yet", so it clears the previous decision; the other two record who
 * decided and when. The reason is kept only while the book is rejected.
 */
function reviewFields(status: BookStatus, reviewer: User, rejectionReason: string | null = null) {
  if (status === 'PENDING') {
    return { status, reviewedById: null, reviewedAt: null, rejectionReason: null };
  }
  return {
    status,
    reviewedById: reviewer.id,
    reviewedAt: new Date(),
    rejectionReason: status === 'REJECTED' ? rejectionReason : null,
  };
}

/**
 * Loads what the rules need to know about a book before a change, inside the
 * caller's transaction, and answers 404 if the viewer may not see it.
 *
 * The row is locked until the transaction ends. Without the lock a submitter's
 * edit could read "pending", wait while a moderator approves the book, and
 * then overwrite the text that was just approved.
 */
async function loadForChange(tx: TransactionClient, id: string, viewer: User) {
  await tx.$queryRaw`SELECT 1 FROM books WHERE id = ${id}::uuid FOR UPDATE`;
  const existing = await tx.book.findUnique({
    where: { id },
    select: { createdById: true, status: true },
  });
  if (!existing || !canSeeBook(viewer, existing)) throw notFound('Book');
  return existing;
}

export async function updateBook(id: string, input: ParsedBookInput, viewer: User): Promise<Book> {
  const record = await prisma.$transaction(async (tx) => {
    const existing = await loadForChange(tx, id, viewer);
    const refusal = editRefusal(viewer, existing);
    if (refusal) throw forbidden(refusal);

    const { fields, authorLinks, genreLinks } = await prepareBookData(tx, input);
    return tx.book.update({
      where: { id },
      data: {
        ...fields,
        ...(editResubmits(viewer, existing) ? reviewFields('PENDING', viewer) : {}),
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
    const existing = await loadForChange(tx, id, viewer);
    const refusal = deleteRefusal(viewer, existing);
    if (refusal) throw forbidden(refusal);
    // Link rows go with the book (ON DELETE CASCADE). Authors are kept even if
    // this was their last book, so adding it again reuses the same author.
    await tx.book.delete({ where: { id } });
  });
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

/**
 * Records a moderator's decision. The caller states the outcome it wants, so
 * repeating a request leaves the book in the same state. A decision can be
 * changed later: an approved book can be rejected and the reverse.
 *
 * The route has already checked that `reviewer` is a volunteer or an admin.
 */
export async function reviewBook(
  id: string,
  reviewer: User,
  decision: { status: 'APPROVED' } | { status: 'REJECTED'; reason: string | null },
): Promise<Book> {
  const record = await prisma.$transaction(async (tx) => {
    await loadForChange(tx, id, reviewer);
    return tx.book.update({
      where: { id },
      data: reviewFields(
        decision.status,
        reviewer,
        decision.status === 'REJECTED' ? decision.reason : null,
      ),
      include: bookInclude(reviewer),
    });
  });
  return toBook(record, reviewer, (await getRatingStats([record.id])).get(record.id));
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
  await assertBookVisible(bookId, viewer);

  if (isFavourite) {
    // A single INSERT ... ON CONFLICT DO NOTHING, so a double click is harmless.
    await prisma.favourite.createMany({
      data: [{ userId: viewer.id, bookId }],
      skipDuplicates: true,
    });
  } else {
    await prisma.favourite.deleteMany({ where: { userId: viewer.id, bookId } });
  }
  return { isFavourite };
}
