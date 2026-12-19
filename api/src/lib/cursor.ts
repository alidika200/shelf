import { validationError } from './errors.js';

/**
 * Pagination cursors.
 *
 * The API only ever exposes an opaque `nextCursor` string. Today it encodes a
 * row offset, which is simple and adequate for a library of a few hundred
 * books. Because clients never look inside it, the encoding can later change
 * to a keyset position (last sort value + id) without touching the frontend.
 *
 * Known trade-off of offsets: if a book is added or removed while someone is
 * scrolling, one item can be repeated or skipped at a page boundary.
 */

const MAX_OFFSET = 100_000;

export function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof parsed === 'object' && parsed !== null && 'o' in parsed) {
      const offset = parsed.o;
      if (
        typeof offset === 'number' &&
        Number.isInteger(offset) &&
        offset >= 0 &&
        offset <= MAX_OFFSET
      ) {
        return offset;
      }
    }
  } catch {
    // Fall through: malformed base64 or JSON is reported the same way.
  }
  throw validationError([{ path: 'cursor', message: 'Invalid cursor' }]);
}
