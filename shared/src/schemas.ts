import { z } from 'zod';
import {
  ASSIGNABLE_ROLES,
  BOOK_STATUSES,
  ROLES,
  SHELF_STATUSES,
  type BookStatus,
} from './models.js';

/**
 * Request validation. The API parses every request with these schemas and the
 * web app uses the same ones as form resolvers, so the two cannot drift.
 */

export const LIMITS = {
  email: { max: 254 },
  // bcrypt only hashes the first 72 BYTES of its input, so longer passwords
  // are refused rather than silently truncated. `maxBytes` is measured in
  // UTF-8, where one character can take up to four bytes.
  password: { min: 8, maxBytes: 72 },
  userName: { max: 80 },
  title: { max: 200 },
  // Room for the longest blurb in the starter library, so every book stays editable.
  description: { max: 2000 },
  coverUrl: { max: 500 },
  publishedYear: { min: 1, max: 2100 },
  authorName: { max: 120 },
  authorsPerBook: { min: 1, max: 10 },
  genresPerBook: { min: 1, max: 5 },
  searchQuery: { max: 100 },
  rating: { min: 1, max: 5 },
  reviewBody: { max: 600 },
  replyBody: { max: 600 },
  pageSize: { min: 1, max: 60, default: 24 },
  authorSuggestions: { min: 1, max: 50, default: 10 },
  collectionName: { max: 50 },
  likedGenres: { max: 5 },
  collectionsPerUser: { max: 50 },
  rejectionReason: { max: 500 },
} as const;

export const BOOK_SORTS = ['relevance', 'newest', 'title', 'year', 'rating'] as const;
export type BookSort = (typeof BOOK_SORTS)[number];

/**
 * Values of the `shelf` list filter: one shelf, or `ANY` for every book the
 * viewer has shelved.
 */
export const SHELF_FILTERS = [...SHELF_STATUSES, 'ANY'] as const;
export type ShelfFilter = (typeof SHELF_FILTERS)[number];

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(LIMITS.email.max, 'Email is too long')
  .pipe(z.email('Enter a valid email address'));

/**
 * Length of a string once encoded as UTF-8. Written out by hand because this
 * package targets both Node and the browser and declares neither's globals.
 */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint <= 0x7f) bytes += 1;
    else if (codePoint <= 0x7ff) bytes += 2;
    else if (codePoint <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

// Allow letters from any script and their combining marks. A separator must
// connect two parts of a name, as in Anne-Marie, O’Connor or de la Cruz.
// A blank value is allowed here so the optional last name can be cleared.
const personalNamePattern = /^(?:\p{L}[\p{L}\p{M}]*(?:[ '’‐‑-]\p{L}[\p{L}\p{M}]*)*)?$/u;

function personalName(label: string) {
  return z
    .string({ error: `Enter a valid ${label.toLowerCase()}` })
    .trim()
    .normalize('NFC')
    .overwrite((name) => name.replace(/\p{Zs}+/gu, ' '))
    .max(LIMITS.userName.max, `${label} must be at most ${LIMITS.userName.max} characters`)
    .regex(personalNamePattern, 'Use letters with spaces, hyphens or apostrophes between them.');
}

export const registerSchema = z.strictObject({
  firstName: personalName('First name').min(1, 'First name is required'),
  lastName: personalName('Last name')
    .transform((name) => name || undefined)
    .optional(),
  email,
  password: z
    .string()
    .min(LIMITS.password.min, `Password must be at least ${LIMITS.password.min} characters`)
    .refine(
      (value) => utf8ByteLength(value) <= LIMITS.password.maxBytes,
      `Password is too long (at most ${LIMITS.password.maxBytes} bytes; accented characters and emoji count as more than one)`,
    ),
});

export const loginSchema = z.strictObject({
  email,
  // No length rules on login: a wrong password should fail as invalid
  // credentials, not reveal the password policy.
  password: z.string().min(1, 'Password is required'),
});

export const bookInputSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1, 'Title is required')
    .max(LIMITS.title.max, `Title must be at most ${LIMITS.title.max} characters`),
  description: z
    .string()
    .trim()
    .max(LIMITS.description.max, `Description must be at most ${LIMITS.description.max} characters`)
    .nullish(),
  // An empty string is accepted and stored as "no cover", so a cleared form
  // field does not need special handling on the client.
  coverUrl: z
    .string()
    .trim()
    .max(LIMITS.coverUrl.max, 'Cover URL is too long')
    .pipe(z.union([z.literal(''), z.url({ protocol: /^https?$/ })], 'Enter a valid http(s) URL'))
    .nullish(),
  publishedYear: z
    .number('Year must be a number')
    .int('Year must be a whole number')
    .min(LIMITS.publishedYear.min, 'Enter a valid year')
    .max(LIMITS.publishedYear.max, 'Enter a valid year')
    .nullish(),
  authors: z
    .array(
      z
        .string()
        .trim()
        .min(1, 'Author name is required')
        .max(LIMITS.authorName.max, 'Author name is too long'),
    )
    .min(LIMITS.authorsPerBook.min, 'Add at least one author')
    .max(LIMITS.authorsPerBook.max, `Add at most ${LIMITS.authorsPerBook.max} authors`),
  genreIds: z
    .array(z.uuid('Unknown genre'))
    .min(LIMITS.genresPerBook.min, 'Choose at least one genre')
    .max(LIMITS.genresPerBook.max, `Choose at most ${LIMITS.genresPerBook.max} genres`),
});

/** Body of `POST /api/books/:id/reject`. An empty reason is stored as none. */
export const rejectBookSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .max(
      LIMITS.rejectionReason.max,
      `Reason must be at most ${LIMITS.rejectionReason.max} characters`,
    )
    .optional(),
});

/** Body of `PUT /api/preferences`: the complete list of genres the reader likes. */
export const preferencesInputSchema = z.strictObject({
  genreIds: z
    .array(z.uuid('Unknown genre'))
    .max(LIMITS.likedGenres.max, `Choose at most ${LIMITS.likedGenres.max} genres`),
});

/** Body of `POST /api/collections` and `PUT /api/collections/:id`. */
export const collectionInputSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1, 'Give the collection a name')
    .max(LIMITS.collectionName.max, `Name must be at most ${LIMITS.collectionName.max} characters`),
});

/**
 * Body of `PUT /api/books/:id/collections`: every collection the book should be
 * in. The complete list, so ticking boxes is one request that is safe to repeat.
 */
export const bookCollectionsInputSchema = z.strictObject({
  collectionIds: z.array(z.uuid('Unknown collection')).max(LIMITS.collectionsPerUser.max),
});

/** Body of `PUT /api/books/:id/shelf`. */
export const shelfInputSchema = z.strictObject({
  shelf: z.enum(SHELF_STATUSES, 'Choose a shelf: WANT_TO_READ, READING or READ'),
});

const year = z.coerce
  .number('Year must be a number')
  .int('Year must be a whole number')
  .min(LIMITS.publishedYear.min)
  .max(LIMITS.publishedYear.max);

/** Query string of `GET /api/books`. Values arrive as strings and are coerced. */
export const bookListQuerySchema = z.strictObject({
  // Composed form (NFC), the form names are stored in, so an accent typed as a
  // separate character still matches.
  q: z.string().normalize('NFC').trim().max(LIMITS.searchQuery.max).optional(),
  /** Comma-separated genre slugs; a book matches if it has any of them. */
  genres: z
    .string()
    .transform((value) =>
      value
        .split(',')
        .map((slug) => slug.trim().toLowerCase())
        .filter(Boolean),
    )
    .optional(),
  authorId: z.uuid().optional(),
  yearFrom: year.optional(),
  yearTo: year.optional(),
  mine: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /** Only books the signed-in user has favourited. */
  favourites: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /**
   * Only books in this state, written in either case (`pending` or `PENDING`).
   * Without `mine` it is the review queue, which the API allows only to
   * volunteers and admins.
   */
  status: z
    .string()
    .transform((value) => value.toUpperCase())
    .pipe(z.enum(BOOK_STATUSES, 'Unknown status'))
    .optional(),
  /**
   * Only books on this shelf of the signed-in user, or on any of them. Written
   * as it reads in a URL (`want-to-read`, `reading`, `read`, `any`) or as the
   * constant in either case (`WANT_TO_READ`), like `status`.
   */
  shelf: z
    .string()
    .transform((value) => value.toUpperCase().replaceAll('-', '_'))
    .pipe(z.enum(SHELF_FILTERS, 'Unknown shelf'))
    .optional(),
  /** Only books in this collection of the signed-in user. */
  collection: z.uuid('Unknown collection').optional(),
  sort: z.enum(BOOK_SORTS).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(LIMITS.pageSize.min)
    .max(LIMITS.pageSize.max)
    .default(LIMITS.pageSize.default),
  cursor: z.string().min(1).max(200).optional(),
});

export const reviewInputSchema = z.strictObject({
  rating: z
    .number('Choose a rating')
    .int('Rating must be a whole number')
    .min(LIMITS.rating.min, `Rating must be between ${LIMITS.rating.min} and ${LIMITS.rating.max}`)
    .max(LIMITS.rating.max, `Rating must be between ${LIMITS.rating.min} and ${LIMITS.rating.max}`),
  // Optional: a rating on its own is a valid review. An empty string is stored as none.
  body: z
    .string()
    .trim()
    .max(LIMITS.reviewBody.max, `Review must be at most ${LIMITS.reviewBody.max} characters`)
    .nullish(),
});

export const replyInputSchema = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1, 'Write a reply first')
    .max(LIMITS.replyBody.max, `Reply must be at most ${LIMITS.replyBody.max} characters`),
});

/** Query string of `GET /api/books/:id/reviews`. */
export const reviewListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  cursor: z.string().min(1).max(200).optional(),
});

/** Query string of `GET /api/books/similar`. */
export const similarBooksQuerySchema = z.strictObject({
  title: z.string().trim().min(2, 'Enter at least 2 characters').max(LIMITS.title.max),
  /** Leaves one book out, so a book being edited or reviewed does not match itself. */
  excludeId: z.uuid().optional(),
});

/** Query string of `GET /api/users`. */
export const userListQuerySchema = z.strictObject({
  q: z.string().trim().max(LIMITS.searchQuery.max).optional(),
  role: z.string().toUpperCase().pipe(z.enum(ROLES, 'Unknown role')).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(200).optional(),
});

/** Body of `PUT /api/users/:id/role`. */
export const userRoleInputSchema = z.strictObject({
  role: z.enum(ASSIGNABLE_ROLES, 'Choose USER or VOLUNTEER'),
});

/** Query string of `GET /api/authors`. */
export const authorListQuerySchema = z.strictObject({
  q: z.string().trim().max(LIMITS.authorName.max).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(LIMITS.authorSuggestions.min)
    .max(LIMITS.authorSuggestions.max)
    .default(LIMITS.authorSuggestions.default),
});

/** What a form or client sends. */
export type RegisterInput = z.input<typeof registerSchema>;
export type LoginInput = z.input<typeof loginSchema>;
export type BookInput = z.input<typeof bookInputSchema>;
export type ReviewInput = z.input<typeof reviewInputSchema>;
export type ReplyInput = z.input<typeof replyInputSchema>;
export type RejectBookInput = z.input<typeof rejectBookSchema>;
export type ShelfInput = z.input<typeof shelfInputSchema>;
export type PreferencesInput = z.input<typeof preferencesInputSchema>;
export type CollectionInput = z.input<typeof collectionInputSchema>;
export type BookCollectionsInput = z.input<typeof bookCollectionsInputSchema>;
export type UserRoleInput = z.input<typeof userRoleInputSchema>;

/** What the server works with after parsing. */
export type BookListQuery = z.output<typeof bookListQuerySchema>;
export type AuthorListQuery = z.output<typeof authorListQuerySchema>;
export type UserListQuery = z.output<typeof userListQuerySchema>;
export type SimilarBooksQuery = z.output<typeof similarBooksQuerySchema>;

/** Filters the web app can put on `GET /api/books`, before serialisation. */
export interface BookListParams {
  q?: string;
  genres?: string[];
  authorId?: string;
  yearFrom?: number;
  yearTo?: number;
  mine?: boolean;
  favourites?: boolean;
  status?: BookStatus;
  shelf?: ShelfFilter;
  collection?: string;
  sort?: BookSort;
  limit?: number;
  cursor?: string;
}
