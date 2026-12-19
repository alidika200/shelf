import type { Book, BookStatus, FavouriteResponse, User } from '@book-library/shared';
import type { z } from 'zod';
import type { bookInputSchema } from '@book-library/shared';
import { prisma, type TransactionClient } from '../../db.js';
import { forbidden, notFound, validationError } from '../../lib/errors.js';
import { emptyToNull, nameKey, normaliseName } from '../../lib/text.js';
import { getRatingStats } from '../reviews/reviews.service.js';
import { assertBookVisible, bookInclude, toBook } from './books.loader.js';
import {
  canSeeBook,
  deleteRefusal,
  editRefusal,
  editResubmits,
  initialStatus,
} from './books.policy.js';

type ParsedBookInput = z.output<typeof bookInputSchema>;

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
