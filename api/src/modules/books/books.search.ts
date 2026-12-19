import type {
  Book,
  BookListQuery,
  BookSort,
  BookStatus,
  Page,
  SimilarBooksQuery,
  User,
} from '@book-library/shared';
import { prisma } from '../../db.js';
import { Prisma } from '../../generated/prisma/client.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { forbidden, unauthenticated } from '../../lib/errors.js';
import { toPrefixTsQuery } from '../../lib/text.js';
import { loadBooks } from './books.loader.js';
import { isModerator, visibleBooksSql } from './books.policy.js';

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
