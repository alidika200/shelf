import type {
  Book,
  RecommendationReason,
  RecommendationsResponse,
  User,
} from '@book-library/shared';
import { prisma } from '../../db.js';
import { Prisma } from '../../generated/prisma/client.js';
import { assertBookVisible, loadBooks } from '../books/books.service.js';
import { getPreferences } from '../preferences/preferences.service.js';

const LIMIT = 6;
/** A shared author says more about two books than a shared genre does. */
const AUTHOR_POINTS = 3;
const GENRE_POINTS = 1;
/** A genre the reader picked themselves counts for more than one seen on a book. */
const CHOSEN_GENRE_POINTS = 2;
/** With fewer liked books than this, a list would mostly be guesswork. */
const BOOKS_FOR_A_TASTE = 3;
/** Keeps one favourite author from filling a reader's whole list. */
const MAX_PER_AUTHOR = 2;

/** Breaks ties, and ranks books when there is nothing else to go on. */
const byPopularity = Prisma.sql`
  (SELECT avg(r.rating) FROM reviews r WHERE r.book_id = b.id) DESC NULLS LAST,
  (SELECT count(*) FROM favourites f WHERE f.book_id = b.id) DESC,
  b.id ASC`;

interface Candidate {
  id: string;
  authorId: string;
}
const firstAuthor = Prisma.sql`(
  SELECT ba.author_id FROM book_authors ba WHERE ba.book_id = b.id ORDER BY ba.position LIMIT 1
) AS "authorId"`;

const toIds = (rows: { id: string }[]) => rows.map((row) => row.id);

/**
 * Approved books that fit a taste, best first: they share authors and genres
 * with `liked` books, or belong to a genre the reader chose. Both kinds of
 * recommendation use it: the books related to one book are simply the case
 * where a single book is liked.
 *
 * Scored in one query on every request. That is quick for a few hundred books
 * and never stale; a large catalogue would compute scores in the background.
 */
async function booksLike(
  taste: { liked: string[]; genres?: string[] },
  exclude: string[],
  limit: number,
): Promise<Candidate[]> {
  const { liked, genres = [] } = taste;
  return prisma.$queryRaw<Candidate[]>`
    SELECT b.id, ${firstAuthor} FROM books b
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
        ) + ${CHOSEN_GENRE_POINTS}::int * (
          SELECT count(*) FROM book_genres mine
          WHERE mine.book_id = b.id AND mine.genre_id = ANY(${genres}::uuid[])
        ) AS score
    ) s
    WHERE b.status = 'APPROVED' AND b.id <> ALL(${exclude}::uuid[]) AND s.score > 0
    ORDER BY s.score DESC, ${byPopularity}
    LIMIT ${limit}`;
}

/** The best `LIMIT` candidates with at most `MAX_PER_AUTHOR` by one author. */
function varied(candidates: Candidate[]): string[] {
  const perAuthor = new Map<string, number>();
  const picks = candidates.filter(({ authorId }) => {
    const count = (perAuthor.get(authorId) ?? 0) + 1;
    perAuthor.set(authorId, count);
    return count <= MAX_PER_AUTHOR;
  });
  return toIds(picks.slice(0, LIMIT));
}

/** Enough candidates to still fill the list after `varied` has skipped some. */
const CANDIDATES = LIMIT * 8;

/** "You might also like" on a book's page. */
export async function getRelatedBooks(bookId: string, viewer: User | undefined): Promise<Book[]> {
  await assertBookVisible(bookId, viewer);
  return loadBooks(toIds(await booksLike({ liked: [bookId] }, [bookId], LIMIT)), viewer);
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
 * Why each book was picked, in terms the reader recognises: an author they like,
 * otherwise the genre of the book that weighs most in their taste.
 */
async function explain(
  books: Book[],
  liked: string[],
  chosenGenres: string[],
): Promise<Record<string, RecommendationReason>> {
  const [authors, genres] = await Promise.all([
    prisma.bookAuthor.findMany({ where: { bookId: { in: liked } }, select: { authorId: true } }),
    prisma.bookGenre.groupBy({
      by: ['genreId'],
      where: { bookId: { in: liked } },
      _count: { _all: true },
    }),
  ]);
  const likedAuthors = new Set(authors.map((row) => row.authorId));
  const weight = new Map(genres.map((row) => [row.genreId, GENRE_POINTS * row._count._all]));
  for (const id of chosenGenres) weight.set(id, (weight.get(id) ?? 0) + CHOSEN_GENRE_POINTS);

  return Object.fromEntries(
    books.map((book): [string, RecommendationReason] => {
      const author = book.authors.find(({ id }) => likedAuthors.has(id));
      if (author) return [book.id, { type: 'author', name: author.name }];
      const [genre] = book.genres
        .filter(({ id }) => weight.has(id))
        .sort((a, b) => weight.get(b.id)! - weight.get(a.id)!);
      return [book.id, { type: 'genre', name: genre?.name ?? null }];
    }),
  );
}

/**
 * Books picked for the viewer. They need a taste first: a genre chosen in the
 * welcome questions, or a few books they like. Until then, and for guests, the
 * answer is popular books, `personalised` is false so the page can say so, and
 * `booksNeeded` tells the reader how far they are.
 */
export async function getRecommendations(
  viewer: User | undefined,
): Promise<RecommendationsResponse> {
  const [history, chosen] = viewer
    ? await Promise.all([readingHistory(viewer), getPreferences(viewer)])
    : [[], { genreIds: [] }];
  const known = toIds(history);
  const liked = toIds(history.filter((book) => book.liked));

  if (chosen.genreIds.length > 0 || liked.length >= BOOKS_FOR_A_TASTE) {
    const taste = { liked, genres: chosen.genreIds };
    const items = await loadBooks(varied(await booksLike(taste, known, CANDIDATES)), viewer);
    if (items.length > 0) {
      const reasons = await explain(items, liked, chosen.genreIds);
      return { personalised: true, items, reasons, booksNeeded: 0 };
    }
  }

  const popular = await prisma.$queryRaw<Candidate[]>`
    SELECT b.id, ${firstAuthor} FROM books b
    WHERE b.status = 'APPROVED' AND b.id <> ALL(${known}::uuid[])
    ORDER BY ${byPopularity}
    LIMIT ${CANDIDATES}`;
  const items = await loadBooks(varied(popular), viewer);
  return {
    personalised: false,
    items,
    reasons: Object.fromEntries(items.map(({ id }) => [id, { type: 'popular', name: null }])),
    booksNeeded: viewer ? Math.max(1, BOOKS_FOR_A_TASTE - liked.length) : 0,
  };
}
