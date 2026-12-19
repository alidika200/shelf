import type { ShelfCounts, ShelfResponse, ShelfStatus, User } from '@book-library/shared';
import { prisma } from '../../db.js';
import { retryOnConflict } from '../../lib/retry-on-conflict.js';
import { visibleBooksSql } from '../books/books.policy.js';
import { assertBookVisible } from '../books/books.service.js';

/**
 * Sets which of `viewer`'s shelves a book is on; `null` takes it off all of
 * them. The caller states the result it wants rather than asking to toggle or
 * to "move", so repeating a request (a double click, a retry after a timeout)
 * leaves the same state. Placing and moving are one operation for the same
 * reason: the client never needs to know where the book was before.
 *
 * There is one row per user and book, so a book cannot be on two shelves.
 */
export async function setShelf(
  bookId: string,
  viewer: User,
  shelf: ShelfStatus | null,
): Promise<ShelfResponse> {
  await assertBookVisible(bookId, viewer);

  if (shelf) {
    await retryOnConflict(() =>
      prisma.shelfEntry.upsert({
        where: { userId_bookId: { userId: viewer.id, bookId } },
        update: { shelf },
        create: { userId: viewer.id, bookId, shelf },
      }),
    );
  } else {
    await prisma.shelfEntry.deleteMany({ where: { userId: viewer.id, bookId } });
  }
  return { shelf };
}

/**
 * How many books `viewer` has on each shelf, for navigation badges.
 *
 * Counts only approved books the viewer can see, which is the scope of
 * `GET /api/books?shelf=...` without other filters, so each number equals the
 * `total` of the list it labels. A shelved book that is later rejected keeps
 * its row and is counted again if it is re-approved.
 */
export async function getShelfCounts(viewer: User): Promise<ShelfCounts> {
  const rows = await prisma.$queryRaw<{ shelf: ShelfStatus; count: number }[]>`
    SELECT s.shelf, count(*)::int AS count
    FROM shelf_entries s JOIN books b ON b.id = s.book_id
    WHERE s.user_id = ${viewer.id}::uuid
      AND ${visibleBooksSql(viewer)} AND b.status = 'APPROVED'
    GROUP BY s.shelf`;

  const on = (shelf: ShelfStatus) => rows.find((row) => row.shelf === shelf)?.count ?? 0;
  const counts = { wantToRead: on('WANT_TO_READ'), reading: on('READING'), read: on('READ') };
  return { ...counts, total: counts.wantToRead + counts.reading + counts.read };
}
