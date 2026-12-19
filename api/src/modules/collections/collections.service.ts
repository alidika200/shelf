import {
  LIMITS,
  type BookCollectionsResponse,
  type Collection,
  type CollectionWithCount,
  type User,
} from '@book-library/shared';
import { prisma } from '../../db.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError, notFound, validationError } from '../../lib/errors.js';
import { retryOnConflict } from '../../lib/retry-on-conflict.js';
import { nameKey, normaliseName } from '../../lib/text.js';
import { visibleBooksSql } from '../books/books.policy.js';
import { assertBookVisible } from '../books/books.service.js';

const summary = { id: true, name: true } satisfies Prisma.CollectionSelect;

/**
 * The viewer's collections with how many books each holds. Counts the books
 * `GET /api/books?collection=...` lists, so the number matches the page.
 */
export async function listCollections(viewer: User): Promise<CollectionWithCount[]> {
  return prisma.$queryRaw<CollectionWithCount[]>`
    SELECT c.id, c.name, count(b.id)::int AS "bookCount"
    FROM collections c
    LEFT JOIN collection_books cb ON cb.collection_id = c.id
    LEFT JOIN books b
      ON b.id = cb.book_id AND b.status = 'APPROVED' AND ${visibleBooksSql(viewer)}
    WHERE c.user_id = ${viewer.id}::uuid
    GROUP BY c.id
    ORDER BY c.name_key ASC`;
}

/** The unique index decides, so two simultaneous requests cannot both succeed. */
async function refuseDuplicateName<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError('NAME_TAKEN', 'You already have a collection with this name.');
    }
    throw error;
  }
}

export async function createCollection(input: string, viewer: User): Promise<Collection> {
  // A soft limit: two requests at once could pass it by one, which is harmless.
  const { max } = LIMITS.collectionsPerUser;
  if ((await prisma.collection.count({ where: { userId: viewer.id } })) >= max) {
    throw validationError([{ path: 'name', message: `You can have up to ${max} collections` }]);
  }
  const name = normaliseName(input);
  return refuseDuplicateName(() =>
    prisma.collection.create({
      data: { name, nameKey: nameKey(name), userId: viewer.id },
      select: summary,
    }),
  );
}

export async function renameCollection(
  id: string,
  input: string,
  viewer: User,
): Promise<Collection> {
  const name = normaliseName(input);
  // Someone else's collection is a 404: it is private, so it does not exist here.
  const { count } = await refuseDuplicateName(() =>
    prisma.collection.updateMany({
      where: { id, userId: viewer.id },
      data: { name, nameKey: nameKey(name) },
    }),
  );
  if (count === 0) throw notFound('Collection');
  return { id, name };
}

/** Deletes the group only. Its books stay on the viewer's shelves. */
export async function deleteCollection(id: string, viewer: User): Promise<void> {
  const { count } = await prisma.collection.deleteMany({ where: { id, userId: viewer.id } });
  if (count === 0) throw notFound('Collection');
}

/**
 * Puts a book in exactly the given collections. Being in a collection means
 * having the book, so one the viewer has not shelved yet goes on "Want to read"
 * first. An empty list leaves the book on its shelf.
 */
export async function setBookCollections(
  bookId: string,
  collectionIds: string[],
  viewer: User,
): Promise<BookCollectionsResponse> {
  await assertBookVisible(bookId, viewer);

  const ids = [...new Set(collectionIds)];
  const owned = await prisma.collection.findMany({
    where: { id: { in: ids }, userId: viewer.id },
    select: summary,
    orderBy: { nameKey: 'asc' },
  });
  const known = new Set(owned.map((collection) => collection.id));
  const details = collectionIds.flatMap((id, index) =>
    known.has(id) ? [] : [{ path: `collectionIds.${index}`, message: 'Unknown collection' }],
  );
  if (details.length) throw validationError(details);

  const key = { userId: viewer.id, bookId };
  if (ids.length > 0) {
    // `update: {}` keeps the shelf the book is already on.
    await retryOnConflict(() =>
      prisma.shelfEntry.upsert({
        where: { userId_bookId: key },
        update: {},
        create: { ...key, shelf: 'WANT_TO_READ' },
      }),
    );
  }
  await prisma.$transaction([
    prisma.collectionBook.deleteMany({ where: { ...key, collectionId: { notIn: ids } } }),
    prisma.collectionBook.createMany({
      data: ids.map((collectionId) => ({ ...key, collectionId })),
      skipDuplicates: true,
    }),
  ]);

  const entry = await prisma.shelfEntry.findUnique({ where: { userId_bookId: key } });
  return { shelf: entry?.shelf ?? null, collections: owned };
}
