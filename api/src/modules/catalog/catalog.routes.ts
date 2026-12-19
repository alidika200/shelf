import {
  authorListQuerySchema,
  type Author,
  type GenreWithCount,
  type ListResponse,
} from '@book-library/shared';
import { Router } from 'express';
import { prisma } from '../../db.js';
import { Prisma } from '../../generated/prisma/client.js';
import { nameKey } from '../../lib/text.js';
import { parseWith } from '../../lib/validate.js';
import { visibleBooksSql } from '../books/books.policy.js';

/** Read-only lookups that feed the filters and the book form. */

export const genresRouter = Router();

genresRouter.get('/', async (_req, res) => {
  const genres = await prisma.genre.findMany({
    orderBy: { name: 'asc' },
    // The count sits next to the public catalogue, so it counts what that
    // catalogue shows: approved books, the same number for every viewer.
    include: { _count: { select: { books: { where: { book: { status: 'APPROVED' } } } } } },
  });

  const body: ListResponse<GenreWithCount> = {
    items: genres.map((genre) => ({
      id: genre.id,
      name: genre.name,
      slug: genre.slug,
      bookCount: genre._count.books,
    })),
  };
  res.json(body);
});

export const authorsRouter = Router();

authorsRouter.get('/', async (req, res) => {
  const query = parseWith(authorListQuerySchema, req.query);

  // An author name is text a submitter typed, so it is suggested only to
  // people who can see a book it appears on. Otherwise the name on a pending
  // or rejected submission would be public before anyone had reviewed it.
  // Searching the normalised key makes the match case-insensitive; `strpos`
  // compares plainly, so `%` and `_` in the search text are not wildcards.
  const matchesSearch = query.q
    ? Prisma.sql`strpos(a.name_key, ${nameKey(query.q)}) > 0`
    : Prisma.sql`TRUE`;
  const authors = await prisma.$queryRaw<Author[]>`
    SELECT a.id, a.name FROM authors a
    WHERE ${matchesSearch} AND EXISTS (
      SELECT 1 FROM book_authors ba JOIN books b ON b.id = ba.book_id
      WHERE ba.author_id = a.id AND ${visibleBooksSql(req.user)})
    ORDER BY a.name ASC, a.id ASC
    LIMIT ${query.limit}`;

  const body: ListResponse<Author> = { items: authors };
  res.json(body);
});
