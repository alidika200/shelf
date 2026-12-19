import {
  authorListQuerySchema,
  type Author,
  type GenreWithCount,
  type ListResponse,
} from '@book-library/shared';
import { Router } from 'express';
import { prisma } from '../../db.js';
import { nameKey } from '../../lib/text.js';
import { parseWith } from '../../lib/validate.js';

/** Read-only lookups that feed the filters and the book form. */

export const genresRouter = Router();

genresRouter.get('/', async (_req, res) => {
  const genres = await prisma.genre.findMany({
    orderBy: { name: 'asc' },
    include: { _count: { select: { books: true } } },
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

  const authors = await prisma.author.findMany({
    // Searching the normalised key makes the match case-insensitive.
    where: query.q ? { nameKey: { contains: nameKey(query.q) } } : undefined,
    orderBy: { name: 'asc' },
    take: query.limit,
    select: { id: true, name: true },
  });

  const body: ListResponse<Author> = { items: authors };
  res.json(body);
});
