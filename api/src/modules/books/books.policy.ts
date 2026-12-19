import type { BookPermissions, BookStatus, User } from '@book-library/shared';
import { Prisma } from '../../generated/prisma/client.js';

/**
 * Who may see, change, delete and review a book. Every rule about roles,
 * ownership and approval status is written here once; the services ask these
 * functions and never compare roles or statuses themselves. The answers are
 * also sent to the client as `permissions`, so the UI never re-implements them.
 */

/** The two facts about a book that every rule depends on. */
export interface BookAccess {
  createdById: string;
  status: BookStatus;
}

/** Volunteers and admins: the people who review submissions. */
export function isModerator(viewer: User | undefined): boolean {
  return viewer?.role === 'VOLUNTEER' || viewer?.role === 'ADMIN';
}

// ---------------------------------------------------------------------------
// Visibility. The same rule twice: once for a loaded record, once as SQL.
// Keep the two in step; `moderation.test.ts` exercises both on every read path.
// ---------------------------------------------------------------------------

/**
 * Whether `viewer` may know that the book exists. Approved books are public,
 * a submitter always sees their own, and moderators see everything.
 *
 * A caller that gets `false` must answer exactly as it would for a missing
 * book (404), so the existence of an unapproved submission is never revealed.
 */
export function canSeeBook(viewer: User | undefined, book: BookAccess): boolean {
  if (book.status === 'APPROVED') return true;
  if (!viewer) return false;
  return isModerator(viewer) || viewer.id === book.createdById;
}

/**
 * `canSeeBook` as a SQL condition on a `books` row aliased `b`, for queries
 * that select books (or things reached through books) in bulk.
 */
export function visibleBooksSql(viewer: User | undefined): Prisma.Sql {
  if (isModerator(viewer)) return Prisma.sql`TRUE`;
  if (!viewer) return Prisma.sql`b.status = 'APPROVED'`;
  return Prisma.sql`(b.status = 'APPROVED' OR b.created_by_id = ${viewer.id}::uuid)`;
}

// ---------------------------------------------------------------------------
// Changes. Each function returns `null` when the action is allowed, or the
// sentence to show the viewer when it is not. They assume the viewer can see
// the book; callers check visibility first.
// ---------------------------------------------------------------------------

const NOT_YOURS = 'You can only change books you added.';

/**
 * Moderators may edit any book. A submitter may edit their own only until it
 * is approved: otherwise they could have something harmless approved and then
 * replace it with anything, and it would already be public.
 */
export function editRefusal(viewer: User | undefined, book: BookAccess): string | null {
  if (isModerator(viewer)) return null;
  if (viewer?.id !== book.createdById) return NOT_YOURS;
  if (book.status === 'APPROVED') {
    return 'This book has been approved and can no longer be changed by its submitter.';
  }
  return null;
}

/**
 * Admins may delete any book and volunteers any book they added themselves.
 * A submitter may withdraw their own book only until it is approved; after
 * that it is part of the public catalogue and removing it is an admin's call.
 */
export function deleteRefusal(viewer: User | undefined, book: BookAccess): string | null {
  if (viewer?.role === 'ADMIN') return null;
  if (viewer?.id !== book.createdById) {
    return viewer?.role === 'VOLUNTEER'
      ? 'Only an admin can delete books added by others.'
      : NOT_YOURS;
  }
  if (viewer.role === 'USER' && book.status === 'APPROVED') {
    return 'This book has been approved and can no longer be deleted by its submitter.';
  }
  return null;
}

/**
 * Whether an edit by `viewer` sends the book back to the review queue: a
 * submitter changing a rejected book is asking for it to be looked at again.
 * A moderator's edit never changes the status.
 */
export function editResubmits(viewer: User, book: BookAccess): boolean {
  return !isModerator(viewer) && book.status === 'REJECTED';
}

/** The status a book starts with: moderators' own additions need no second review. */
export function initialStatus(viewer: User): BookStatus {
  return isModerator(viewer) ? 'APPROVED' : 'PENDING';
}

export function bookPermissions(viewer: User | undefined, book: BookAccess): BookPermissions {
  return {
    canEdit: editRefusal(viewer, book) === null,
    canDelete: deleteRefusal(viewer, book) === null,
    canReview: isModerator(viewer),
  };
}

/** The rejection reason is feedback for the submitter, not public text. */
export function canSeeRejectionReason(viewer: User | undefined, book: BookAccess): boolean {
  return isModerator(viewer) || viewer?.id === book.createdById;
}
