import type { Book, RecommendationsResponse, User } from '@book-library/shared';
import { prisma } from '../../db.js';
import { Prisma } from '../../generated/prisma/client.js';
import { assertBookVisible, loadBooks } from '../books/books.service.js';

const LIMIT = 6;
/** A shared author says more about two books than a shared genre does. */
const AUTHOR_POINTS = 3;
const GENRE_POINTS = 1;

/** Breaks ties, and ranks books when there is nothing else to go on. */
const byPopularity = Prisma.sql`
  (SELECT avg(r.rating) FROM reviews r WHERE r.book_id = b.id) DESC NULLS LAST,
  (SELECT count(*) FROM favourites f WHERE f.book_id = b.id) DESC,
  b.id ASC`;

const toIds = (rows: { id: string }[]) => rows.map((row) => row.id);

/**
 * Approved books that share the most authors and genres with `liked`, best
 * first. Both kinds of recommendation use it: the books related to one book are
 * simply the case where a single book is liked.
 *
 * Scored in one query on every request. That is quick for a few hundred books
 * and never stale; a large catalogue would compute scores in the background.
 */
async function booksLike(liked: string[], exclude: string[]): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT b.id FROM books b
    CROSS JOIN LATERAL (
      SELECT
        ${AUTHOR_POINTS}::int * (
          SELECT count(*) FROM book_authors mine
          JOIN book_authors theirs ON theirs.author_id = mine.author_id
          WHERE mine.book_id = b.id AND theirs.book_id = ANY(${liked}::uuid[])
        ) + ${GENRE_POINTS}::int * (
          SELECT count(*) FROM book_genres mine
          JOIN book_genres theirs ON theirs.genre_id = mine.genre_id
          WHERE mine.book_id = b.id AND theirs.book_id = ANY(${liked}::uuid[])
        ) AS score
    ) s
    WHERE b.status = 'APPROVED' AND b.id <> ALL(${exclude}::uuid[]) AND s.score > 0
    ORDER BY s.score DESC, ${byPopularity}
    LIMIT ${LIMIT}`;
  return toIds(rows);
}

/** "You might also like" on a book's page. */
export async function getRelatedBooks(bookId: string, viewer: User | undefined): Promise<Book[]> {
  await assertBookVisible(bookId, viewer);
  return loadBooks(await booksLike([bookId], [bookId]), viewer);
}

/**
 * Every book the reader has favourited, shelved or reviewed. All of them are
 * left out of the recommendations, since the reader knows them already. They
 * also say what the reader likes, except where the reader's own rating says
 * otherwise: below 4 stars is not a recommendation for more of the same.
 */
async function readingHistory(viewer: User): Promise<{ id: string; liked: boolean }[]> {
  return prisma.$queryRaw<{ id: string; liked: boolean }[]>`
    SELECT known.id, coalesce(r.rating >= 4, TRUE) AS liked
    FROM (
      SELECT book_id AS id FROM favourites WHERE user_id = ${viewer.id}::uuid
      UNION SELECT book_id FROM shelf_entries WHERE user_id = ${viewer.id}::uuid
      UNION SELECT book_id FROM reviews WHERE user_id = ${viewer.id}::uuid
    ) known
    LEFT JOIN reviews r ON r.book_id = known.id AND r.user_id = ${viewer.id}::uuid`;
}

/**
 * Books picked for the viewer, or the most popular ones for guests and readers
 * who have not liked anything yet. `personalised` says which, so the page can
 * title the list honestly.
 */
export async function getRecommendations(
  viewer: User | undefined,
): Promise<RecommendationsResponse> {
  const history = viewer ? await readingHistory(viewer) : [];
  const known = toIds(history);

  const picks = await booksLike(toIds(history.filter((book) => book.liked)), known);
  if (picks.length > 0) return { personalised: true, items: await loadBooks(picks, viewer) };

  const popular = await prisma.$queryRaw<{ id: string }[]>`
    SELECT b.id FROM books b
    WHERE b.status = 'APPROVED' AND b.id <> ALL(${known}::uuid[])
    ORDER BY ${byPopularity}
    LIMIT ${LIMIT}`;
  return { personalised: false, items: await loadBooks(toIds(popular), viewer) };
}
