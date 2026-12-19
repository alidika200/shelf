import { createRequire } from 'node:module';
import {
  authorListQuerySchema,
  bookCollectionsInputSchema,
  bookInputSchema,
  bookListQuerySchema,
  collectionInputSchema,
  ERROR_STATUS,
  LIMITS,
  loginSchema,
  preferencesInputSchema,
  registerSchema,
  rejectBookSchema,
  replyInputSchema,
  reviewInputSchema,
  reviewListQuerySchema,
  shelfInputSchema,
  similarBooksQuerySchema,
  userListQuerySchema,
  userRoleInputSchema,
  type ErrorCode,
} from '@book-library/shared';
import { config } from '../config.js';
import type {
  HttpMethod,
  JsonSchema,
  OpenApiDocument,
  OperationObject,
  ParameterObject,
  PathItemObject,
  ResponseObject,
} from './openapi.types.js';
import { describedRequestSchema, queryParameters, requestSchema } from './request-schemas.js';
import { responseRef, responseSchemas, type ResponseSchemaName } from './response-schemas.js';

/**
 * The OpenAPI document served at `/api/openapi.json`.
 *
 * Three sources feed it, in order of preference:
 *  1. request bodies and query strings come from the shared Zod schemas;
 *  2. statuses of errors come from the shared `ERROR_STATUS` table, and limits
 *     quoted in prose from `LIMITS` and the config;
 *  3. everything that exists only as behaviour (who may call what, which
 *     errors an endpoint raises, the prose) is written in this file.
 * `tests/openapi.test.ts` fails when a route is added to the app without an
 * entry here, or the other way round.
 */

// Works from `src/docs` and from the compiled `dist/docs` alike: both sit two
// levels below `api/package.json`.
const { version } = createRequire(import.meta.url)('../../package.json') as { version: string };

const SESSION = 'cookieAuth';

/** Who may call an operation; decides its `security` and its 401 response. */
type Access =
  /** The answer does not depend on who is asking. */
  | 'public'
  /** Guests are welcome; a session only personalises the answer. */
  | 'optional'
  /** A session is required. */
  | 'session';

interface OperationSpec {
  operationId: string;
  tag: string;
  summary: string;
  description: string;
  access: Access;
  parameters?: OperationObject['parameters'];
  /** Schema of the JSON request body, when the operation takes one. */
  body?: JsonSchema;
  /** The body may be left out altogether. */
  bodyOptional?: boolean;
  success: {
    status: 200 | 201 | 204;
    description: string;
    schema?: ResponseSchemaName;
    /** Whether the response sets or clears the session cookie. */
    setsCookie?: boolean;
  };
  /**
   * Why this operation's own logic raises each error code. Added to the implied
   * reasons below, never replacing them: a 403 on a write can be either.
   */
  errors?: Partial<Record<ErrorCode, string>>;
}

const jsonContent = (schema: JsonSchema) => ({ 'application/json': { schema } });

/**
 * Errors that follow from how an operation is declared rather than from its
 * own logic, so they are derived instead of repeated on every operation.
 */
function impliedErrors(
  method: HttpMethod,
  spec: OperationSpec,
): Partial<Record<ErrorCode, string>> {
  return {
    ...(spec.body ? { VALIDATION_ERROR: 'The body is not valid JSON or breaks the schema.' } : {}),
    ...(spec.access === 'session' ? { UNAUTHENTICATED: 'No valid session cookie was sent.' } : {}),
    // `verifyOrigin` runs before every state-changing request.
    ...(method === 'get'
      ? {}
      : { FORBIDDEN: 'The `Origin` header names a site other than the web app.' }),
    INTERNAL_ERROR: 'Unexpected failure. No detail is exposed.',
  };
}

/** One response per HTTP status, listing every error code that produces it. */
function errorResponses(reasons: [ErrorCode, string][]): Record<string, ResponseObject> {
  const byStatus = new Map<number, string[]>();
  for (const [code, reason] of reasons) {
    const lines = byStatus.get(ERROR_STATUS[code]) ?? [];
    byStatus.set(ERROR_STATUS[code], [...lines, `\`${code}\`: ${reason}`]);
  }
  return Object.fromEntries(
    [...byStatus].map(([status, lines]) => [
      String(status),
      { description: lines.join('\n\n'), content: jsonContent(responseRef('ApiError')) },
    ]),
  );
}

function successResponse({ description, schema, setsCookie }: OperationSpec['success']) {
  return {
    description,
    ...(setsCookie
      ? {
          headers: {
            'Set-Cookie': {
              description: `The \`${config.session.cookieName}\` session cookie (HttpOnly, SameSite=Strict).`,
              schema: { type: 'string' },
            },
          },
        }
      : {}),
    ...(schema ? { content: jsonContent(responseRef(schema)) } : {}),
  } satisfies ResponseObject;
}

function operation(method: HttpMethod, spec: OperationSpec): OperationObject {
  const implied = impliedErrors(method, spec);
  const own = Object.entries(spec.errors ?? {}) as [ErrorCode, string][];
  return {
    operationId: spec.operationId,
    tags: [spec.tag],
    summary: spec.summary,
    description: spec.description,
    security: {
      public: [],
      optional: [{}, { [SESSION]: [] }],
      session: [{ [SESSION]: [] }],
    }[spec.access],
    ...(spec.parameters ? { parameters: spec.parameters } : {}),
    ...(spec.body
      ? { requestBody: { required: !spec.bodyOptional, content: jsonContent(spec.body) } }
      : {}),
    responses: {
      [spec.success.status]: successResponse(spec.success),
      // An operation's own reason is listed before the generic one for the same code.
      ...errorResponses([...own, ...(Object.entries(implied) as [ErrorCode, string][])]),
    },
  };
}

function pathItem(operations: Partial<Record<HttpMethod, OperationSpec>>): PathItemObject {
  return Object.fromEntries(
    (Object.entries(operations) as [HttpMethod, OperationSpec][]).map(([method, spec]) => [
      method,
      operation(method, spec),
    ]),
  );
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

const TAGS = {
  system: 'System',
  auth: 'Auth',
  books: 'Books',
  moderation: 'Moderation',
  favourites: 'Favourites',
  shelves: 'Shelves',
  collections: 'Collections',
  recommendations: 'Recommendations',
  reviews: 'Reviews',
  catalog: 'Catalog',
  users: 'Users',
} as const;

/** Ids in a path. A malformed id cannot name a record, so it is a 404, not a 400. */
const idParameter = (name: string, what: string): ParameterObject => ({
  name,
  in: 'path',
  required: true,
  description: `Id of the ${what}. A value that is not a UUID is answered with 404.`,
  schema: { type: 'string', format: 'uuid' },
});

const pathParameters = {
  BookId: idParameter('id', 'book'),
  ReviewId: idParameter('reviewId', 'review'),
  ReplyId: idParameter('replyId', 'reply'),
  UserId: idParameter('id', 'user'),
  CollectionId: idParameter('id', 'collection'),
};

const parameterRef = (name: keyof typeof pathParameters) => ({
  $ref: `#/components/parameters/${name}`,
});

const BOOK = [parameterRef('BookId')];
const REVIEW = [...BOOK, parameterRef('ReviewId')];
const REPLY = [...REVIEW, parameterRef('ReplyId')];

const NO_BOOK = 'No book the caller may see has this id.';
const NO_REVIEW = 'No book the caller may see has this id, or it has no review with this id.';
const NOT_APPROVED = 'The book is not approved, so it cannot be reviewed yet.';
const NOT_MODERATOR = 'The caller is neither a volunteer nor an admin.';
const NOT_ADMIN = 'The caller is not an admin.';
const NO_COLLECTION = 'The caller has no collection with this id.';
const NAME_USED = 'The caller already has a collection with this name, ignoring case.';
const CURSOR = 'The `nextCursor` of the previous page. Omit for the first page.';
const BAD_QUERY =
  'A query parameter is unknown or out of range, or `cursor` did not come from this API.';

const bookBody = describedRequestSchema(bookInputSchema, {
  coverUrl: 'An http(s) URL. An empty string or `null` means no cover.',
  authors:
    'Author names. A name that matches an existing author, ignoring case and spacing, reuses that author; others are created.',
  genreIds: 'Ids from `GET /api/genres`. An id that is not a genre is a `VALIDATION_ERROR`.',
});

const UNKNOWN_GENRE = 'An id in `genreIds` is not a genre.';

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const paths: OpenApiDocument['paths'] = {
  '/api/health': {
    // Declared directly: it is registered ahead of the `/api` middleware, so
    // none of the implied errors can happen and it never touches the database.
    get: {
      operationId: 'getHealth',
      tags: [TAGS.system],
      summary: 'Liveness check',
      description: '**Access: anyone.** Says the process is up. Does not touch the database.',
      security: [],
      responses: {
        200: { description: 'The API is up.', content: jsonContent(responseRef('HealthResponse')) },
      },
    },
  },

  '/api/auth/register': pathItem({
    post: {
      operationId: 'register',
      tag: TAGS.auth,
      summary: 'Create an account and sign in',
      description: `**Access: anyone.** Creates a user with the \`USER\` role (a role cannot be requested) and starts a session. Limited, together with login, to ${config.authRateLimitMax} attempts per client per 15 minutes.`,
      access: 'public',
      body: describedRequestSchema(registerSchema, {
        firstName:
          'Required given name. Letters may be separated by spaces, hyphens or apostrophes. Shown on public credits and reviews.',
        lastName:
          'Optional family name. Uses the same characters as the first name. Omit or leave blank to display only the first name.',
        email: 'Trimmed and lower-cased before it is checked and stored.',
        password: `At most ${LIMITS.password.maxBytes} bytes of UTF-8; accented characters and emoji count as more than one.`,
      }),
      success: {
        status: 201,
        description: 'Account created and signed in.',
        schema: 'SessionResponse',
        setsCookie: true,
      },
      errors: {
        EMAIL_TAKEN: 'An account with this email already exists.',
        RATE_LIMITED: 'Too many register and login attempts from this client.',
      },
    },
  }),

  '/api/auth/login': pathItem({
    post: {
      operationId: 'login',
      tag: TAGS.auth,
      summary: 'Sign in',
      description: `**Access: anyone.** Starts a new session and ends the one the request carried, if any. Limited, together with register, to ${config.authRateLimitMax} attempts per client per 15 minutes.`,
      access: 'public',
      body: requestSchema(loginSchema),
      success: {
        status: 200,
        description: 'Signed in.',
        schema: 'SessionResponse',
        setsCookie: true,
      },
      errors: {
        INVALID_CREDENTIALS:
          'Unknown email or wrong password. The two are deliberately indistinguishable.',
        RATE_LIMITED: 'Too many register and login attempts from this client.',
      },
    },
  }),

  '/api/auth/logout': pathItem({
    post: {
      operationId: 'logout',
      tag: TAGS.auth,
      summary: 'Sign out',
      description:
        '**Access: anyone.** Ends the session the request carried and clears the cookie. Succeeds for guests too, so it is safe to repeat.',
      access: 'optional',
      success: { status: 204, description: 'Signed out.', setsCookie: true },
    },
  }),

  '/api/auth/me': pathItem({
    get: {
      operationId: 'getCurrentUser',
      tag: TAGS.auth,
      summary: 'Current user',
      description:
        '**Access: anyone.** Returns the signed-in user, or `user: null` for a guest. Never 401, so an app can call it on load.',
      access: 'optional',
      success: { status: 200, description: 'The current session.', schema: 'SessionResponse' },
    },
  }),

  '/api/books': pathItem({
    get: {
      operationId: 'listBooks',
      tag: TAGS.books,
      summary: 'List, search, filter, sort and page books',
      description:
        '**Access: anyone**, except that `mine`, `favourites`, `shelf` and `collection` need a session and `status` is for volunteers and admins. Lists approved books unless `mine` or `status` asks for others. Filters combine with AND.',
      access: 'optional',
      parameters: queryParameters(bookListQuerySchema, {
        q: 'Search text, matched against title, description and author names. Word stems match ("wizards" finds "wizard") and the last word may be partial.',
        genres: 'Comma-separated genre slugs. A book matches if it has any of them.',
        authorId: 'Only books by this author.',
        yearFrom: 'Published in this year or later.',
        yearTo: 'Published in this year or earlier.',
        mine: 'Only books the caller added, in every status. Needs a session.',
        status:
          '`pending`, `approved` or `rejected`. Volunteers and admins only, unless combined with `mine`.',
        shelf:
          "`want-to-read`, `reading`, `read`, or `any` of the caller's shelves. Needs a session.",
        collection: "Only books in this collection of the caller's. Needs a session.",
        favourites: 'Only books the caller has favourited. Needs a session.',
        sort: 'Defaults to `relevance` when `q` is given and to `newest` otherwise. `rating` puts the best average first and unreviewed books last.',
        limit: 'Page size.',
        cursor: CURSOR,
      }),
      success: { status: 200, description: 'One page of books.', schema: 'BookPage' },
      errors: {
        VALIDATION_ERROR: BAD_QUERY,
        UNAUTHENTICATED: 'A personal filter or `status` was requested without a session.',
        FORBIDDEN: `\`status\` was used without \`mine\`. ${NOT_MODERATOR}`,
      },
    },
    post: {
      operationId: 'createBook',
      tag: TAGS.books,
      summary: 'Suggest or add a book',
      description:
        '**Access: signed in.** A book from an ordinary user is `PENDING` until a volunteer or admin approves it; one from a volunteer or admin is `APPROVED` at once.',
      access: 'session',
      body: bookBody,
      success: { status: 201, description: 'The new book.', schema: 'Book' },
      errors: { VALIDATION_ERROR: UNKNOWN_GENRE },
    },
  }),

  '/api/books/similar': pathItem({
    get: {
      operationId: 'findSimilarBooks',
      tag: TAGS.books,
      summary: 'Find books with a similar title',
      description:
        '**Access: signed in.** Up to five books the caller may see, closest first, to check before suggesting one that already exists. Tolerates typos. Advice only: creating a book never fails because of it.',
      access: 'session',
      parameters: queryParameters(similarBooksQuerySchema, {
        title: 'The title being suggested.',
        excludeId: 'A book to leave out, such as the one being edited or reviewed.',
      }),
      success: { status: 200, description: 'Similar books.', schema: 'BookList' },
      errors: { VALIDATION_ERROR: 'A query parameter is missing, unknown or out of range.' },
    },
  }),

  '/api/books/{id}': pathItem({
    get: {
      operationId: 'getBook',
      tag: TAGS.books,
      summary: 'Get one book',
      description:
        '**Access: anyone** for approved books. Others are visible only to their submitter, volunteers and admins, and are a 404 for everyone else.',
      access: 'optional',
      parameters: BOOK,
      success: { status: 200, description: 'The book.', schema: 'Book' },
      errors: { NOT_FOUND: NO_BOOK },
    },
    put: {
      operationId: 'replaceBook',
      tag: TAGS.books,
      summary: 'Replace a book',
      description:
        '**Access: volunteers, admins, and the submitter until the book is approved.** A full replacement: every field is taken from the body. When a submitter edits a rejected book it goes back to `PENDING`.',
      access: 'session',
      parameters: BOOK,
      body: bookBody,
      success: { status: 200, description: 'The updated book.', schema: 'Book' },
      errors: {
        VALIDATION_ERROR: UNKNOWN_GENRE,
        FORBIDDEN: 'The caller may not change this book, or it has been approved since.',
        NOT_FOUND: NO_BOOK,
      },
    },
    delete: {
      operationId: 'deleteBook',
      tag: TAGS.books,
      summary: 'Delete a book',
      description:
        '**Access: admins, volunteers for books they added, and the submitter until the book is approved.** Its reviews, favourites and shelf entries go with it; its authors are kept.',
      access: 'session',
      parameters: BOOK,
      success: { status: 204, description: 'Deleted.' },
      errors: {
        FORBIDDEN: 'The caller may not change this book, or it has been approved since.',
        NOT_FOUND: NO_BOOK,
      },
    },
  }),

  '/api/books/{id}/approve': pathItem({
    post: {
      operationId: 'approveBook',
      tag: TAGS.moderation,
      summary: 'Approve a book',
      description: '**Access: volunteers and admins.** Makes the book public. Safe to repeat.',
      access: 'session',
      parameters: BOOK,
      success: { status: 200, description: 'The approved book.', schema: 'Book' },
      errors: { FORBIDDEN: NOT_MODERATOR, NOT_FOUND: NO_BOOK },
    },
  }),

  '/api/books/{id}/reject': pathItem({
    post: {
      operationId: 'rejectBook',
      tag: TAGS.moderation,
      summary: 'Reject a book',
      description:
        '**Access: volunteers and admins.** Hides the book from the public, also if it was approved before. The submitter sees the reason and can edit the book to resubmit it.',
      access: 'session',
      parameters: BOOK,
      body: requestSchema(rejectBookSchema),
      bodyOptional: true,
      success: { status: 200, description: 'The rejected book.', schema: 'Book' },
      errors: { FORBIDDEN: NOT_MODERATOR, NOT_FOUND: NO_BOOK },
    },
  }),

  '/api/books/{id}/shelf': pathItem({
    put: {
      operationId: 'setShelf',
      tag: TAGS.shelves,
      summary: 'Put a book on a shelf',
      description:
        "**Access: signed in.** A book is on at most one of the caller's shelves, so this also moves it. Safe to repeat.",
      access: 'session',
      parameters: BOOK,
      body: requestSchema(shelfInputSchema),
      success: { status: 200, description: 'The resulting shelf.', schema: 'ShelfResponse' },
      errors: { NOT_FOUND: NO_BOOK },
    },
    delete: {
      operationId: 'removeFromShelf',
      tag: TAGS.shelves,
      summary: 'Take a book off its shelf',
      description: '**Access: signed in.** Also takes it out of every collection. Safe to repeat.',
      access: 'session',
      parameters: BOOK,
      success: { status: 200, description: 'The resulting state.', schema: 'ShelfResponse' },
      errors: { NOT_FOUND: NO_BOOK },
    },
  }),

  '/api/books/{id}/collections': pathItem({
    put: {
      operationId: 'setBookCollections',
      tag: TAGS.collections,
      summary: 'Choose the collections a book is in',
      description:
        '**Access: signed in.** Takes the complete list: the book ends up in exactly these collections. A book that is on no shelf yet goes on `WANT_TO_READ`. An empty list leaves it on its shelf.',
      access: 'session',
      parameters: BOOK,
      body: requestSchema(bookCollectionsInputSchema),
      success: {
        status: 200,
        description: 'Where the book is now.',
        schema: 'BookCollectionsResponse',
      },
      errors: {
        VALIDATION_ERROR: "An id is not one of the caller's collections.",
        NOT_FOUND: NO_BOOK,
      },
    },
  }),

  '/api/collections': pathItem({
    get: {
      operationId: 'listCollections',
      tag: TAGS.collections,
      summary: "List the caller's collections",
      description: '**Access: signed in.** By name, with the number of books in each.',
      access: 'session',
      success: { status: 200, description: 'All collections.', schema: 'CollectionList' },
    },
    post: {
      operationId: 'createCollection',
      tag: TAGS.collections,
      summary: 'Create a collection',
      description: `**Access: signed in.** Up to ${LIMITS.collectionsPerUser.max} per user.`,
      access: 'session',
      body: requestSchema(collectionInputSchema),
      success: { status: 201, description: 'The new collection.', schema: 'Collection' },
      errors: { NAME_TAKEN: NAME_USED },
    },
  }),

  '/api/collections/{id}': pathItem({
    put: {
      operationId: 'renameCollection',
      tag: TAGS.collections,
      summary: 'Rename a collection',
      description: '**Access: its owner.** For anyone else it does not exist.',
      access: 'session',
      parameters: [parameterRef('CollectionId')],
      body: requestSchema(collectionInputSchema),
      success: { status: 200, description: 'The renamed collection.', schema: 'Collection' },
      errors: { NAME_TAKEN: NAME_USED, NOT_FOUND: NO_COLLECTION },
    },
    delete: {
      operationId: 'deleteCollection',
      tag: TAGS.collections,
      summary: 'Delete a collection',
      description: '**Access: its owner.** Its books stay on their shelves.',
      access: 'session',
      parameters: [parameterRef('CollectionId')],
      success: { status: 204, description: 'Deleted.' },
      errors: { NOT_FOUND: NO_COLLECTION },
    },
  }),

  '/api/books/{id}/related': pathItem({
    get: {
      operationId: 'listRelatedBooks',
      tag: TAGS.recommendations,
      summary: 'Books related to one book',
      description:
        '**Access: anyone.** Up to six approved books that share its authors (3 points each) or genres (1 point each), best match first.',
      access: 'optional',
      parameters: BOOK,
      success: { status: 200, description: 'Related books.', schema: 'BookList' },
      errors: { NOT_FOUND: NO_BOOK },
    },
  }),

  '/api/recommendations': pathItem({
    get: {
      operationId: 'getRecommendations',
      tag: TAGS.recommendations,
      summary: 'Books recommended for the caller',
      description:
        '**Access: anyone.** Scored like related books, against the genres the caller chose and everything they have favourited, shelved or rated 4 or 5 stars, without the books they already know and with at most two by one author. Personal once the caller has chosen a genre or likes three books; until then, and for guests, it lists popular books.',
      access: 'optional',
      success: {
        status: 200,
        description: 'Up to six books.',
        schema: 'RecommendationsResponse',
      },
    },
  }),

  '/api/preferences': pathItem({
    get: {
      operationId: 'getPreferences',
      tag: TAGS.recommendations,
      summary: 'Genres the caller likes',
      description: '**Access: signed in.**',
      access: 'session',
      success: { status: 200, description: 'The chosen genres.', schema: 'Preferences' },
    },
    put: {
      operationId: 'setPreferences',
      tag: TAGS.recommendations,
      summary: 'Choose the genres the caller likes',
      description: `**Access: signed in.** Takes the complete list, at most ${LIMITS.likedGenres.max}. Recommendations use it at once.`,
      access: 'session',
      body: requestSchema(preferencesInputSchema),
      success: { status: 200, description: 'The chosen genres.', schema: 'Preferences' },
      errors: { VALIDATION_ERROR: 'An id is not a genre.' },
    },
  }),

  '/api/shelves': pathItem({
    get: {
      operationId: 'getShelfCounts',
      tag: TAGS.shelves,
      summary: "Count the books on the caller's shelves",
      description:
        '**Access: signed in.** Each number equals the `total` of `GET /api/books` with the matching `shelf`.',
      access: 'session',
      success: { status: 200, description: 'Books per shelf.', schema: 'ShelfCounts' },
    },
  }),

  '/api/users': pathItem({
    get: {
      operationId: 'listUsers',
      tag: TAGS.users,
      summary: 'List and search users',
      description: '**Access: admins.** Sorted by name.',
      access: 'session',
      parameters: queryParameters(userListQuerySchema, {
        q: 'Part of a name or email address, ignoring case.',
        role: 'Only users with this role.',
        limit: 'Page size.',
        cursor: CURSOR,
      }),
      success: { status: 200, description: 'One page of users.', schema: 'UserPage' },
      errors: { VALIDATION_ERROR: BAD_QUERY, FORBIDDEN: NOT_ADMIN },
    },
  }),

  '/api/users/{id}/role': pathItem({
    put: {
      operationId: 'setUserRole',
      tag: TAGS.users,
      summary: "Change a user's role",
      description:
        '**Access: admins.** Makes someone a volunteer or an ordinary user, effective on their next request. Admin accounts can be neither created nor changed here.',
      access: 'session',
      parameters: [parameterRef('UserId')],
      body: requestSchema(userRoleInputSchema),
      success: { status: 200, description: 'The updated user.', schema: 'ManagedUser' },
      errors: {
        FORBIDDEN: `${NOT_ADMIN} Or the account to change is an admin.`,
        NOT_FOUND: 'No user has this id.',
      },
    },
  }),

  '/api/books/{id}/favourite': pathItem({
    put: {
      operationId: 'addFavourite',
      tag: TAGS.favourites,
      summary: 'Favourite a book',
      description:
        '**Access: signed in.** Favourites are private to the caller. Safe to repeat: favouriting a favourite changes nothing. List them with `GET /api/books?favourites=true`.',
      access: 'session',
      parameters: BOOK,
      success: { status: 200, description: 'The resulting state.', schema: 'FavouriteResponse' },
      errors: { NOT_FOUND: NO_BOOK },
    },
    delete: {
      operationId: 'removeFavourite',
      tag: TAGS.favourites,
      summary: 'Remove a book from favourites',
      description: '**Access: signed in.** Safe to repeat.',
      access: 'session',
      parameters: BOOK,
      success: { status: 200, description: 'The resulting state.', schema: 'FavouriteResponse' },
      errors: { NOT_FOUND: NO_BOOK },
    },
  }),

  '/api/books/{id}/reviews': pathItem({
    get: {
      operationId: 'listReviews',
      tag: TAGS.reviews,
      summary: 'List the reviews of a book',
      description:
        '**Access: anyone.** Most recently written or edited first. Each review comes with its whole reply thread.',
      access: 'optional',
      parameters: [
        ...BOOK,
        ...queryParameters(reviewListQuerySchema, { limit: 'Page size.', cursor: CURSOR }),
      ],
      success: { status: 200, description: 'One page of reviews.', schema: 'ReviewPage' },
      errors: { VALIDATION_ERROR: BAD_QUERY, NOT_FOUND: NO_BOOK },
    },
  }),

  '/api/books/{id}/reviews/mine': pathItem({
    put: {
      operationId: 'saveMyReview',
      tag: TAGS.reviews,
      summary: "Write or replace the caller's review",
      description:
        '**Access: signed in**, including the owner of the book. Each user has at most one review per book, so sending this twice replaces the review rather than adding a second. Replies under it are kept.',
      access: 'session',
      parameters: BOOK,
      body: describedRequestSchema(reviewInputSchema, {
        body: 'Optional text. A rating on its own is a valid review; an empty string is stored as none.',
      }),
      success: { status: 200, description: "The caller's review.", schema: 'Review' },
      errors: { FORBIDDEN: NOT_APPROVED, NOT_FOUND: NO_BOOK },
    },
  }),

  '/api/books/{id}/reviews/{reviewId}': pathItem({
    delete: {
      operationId: 'deleteReview',
      tag: TAGS.reviews,
      summary: 'Delete a review',
      description:
        '**Access: the author of the review, or an admin.** The replies under it are deleted too.',
      access: 'session',
      parameters: REVIEW,
      success: { status: 204, description: 'Deleted.' },
      errors: {
        FORBIDDEN: 'The caller neither wrote this review nor is an admin.',
        NOT_FOUND: NO_REVIEW,
      },
    },
  }),

  '/api/books/{id}/reviews/{reviewId}/replies': pathItem({
    post: {
      operationId: 'addReply',
      tag: TAGS.reviews,
      summary: 'Reply to a review',
      description:
        '**Access: signed in.** Anyone signed in may reply, including the author of the review. Replies are one level deep.',
      access: 'session',
      parameters: REVIEW,
      body: requestSchema(replyInputSchema),
      success: { status: 201, description: 'The new reply.', schema: 'ReviewReply' },
      errors: { FORBIDDEN: NOT_APPROVED, NOT_FOUND: NO_REVIEW },
    },
  }),

  '/api/books/{id}/reviews/{reviewId}/replies/{replyId}': pathItem({
    delete: {
      operationId: 'deleteReply',
      tag: TAGS.reviews,
      summary: 'Delete a reply',
      description: '**Access: the author of the reply, or an admin.**',
      access: 'session',
      parameters: REPLY,
      success: { status: 204, description: 'Deleted.' },
      errors: {
        FORBIDDEN: 'The caller neither wrote this reply nor is an admin.',
        NOT_FOUND:
          'The book, review and reply ids do not name a reply on that review of that book.',
      },
    },
  }),

  '/api/genres': pathItem({
    get: {
      operationId: 'listGenres',
      tag: TAGS.catalog,
      summary: 'List genres',
      description:
        '**Access: anyone.** Every genre, sorted by name, with the number of approved books in it. The list is fixed; genres cannot be created through the API.',
      access: 'public',
      success: { status: 200, description: 'All genres.', schema: 'GenreList' },
    },
  }),

  '/api/authors': pathItem({
    get: {
      operationId: 'listAuthors',
      tag: TAGS.catalog,
      summary: 'Suggest authors',
      description:
        '**Access: anyone.** Authors of books the caller may see, sorted by name, for autocompletion.',
      access: 'optional',
      parameters: queryParameters(authorListQuerySchema, {
        q: 'Part of a name, matched anywhere in it, ignoring case.',
        limit: 'Maximum number of suggestions.',
      }),
      success: { status: 200, description: 'Matching authors.', schema: 'AuthorList' },
      errors: { VALIDATION_ERROR: 'A query parameter is unknown or out of range.' },
    },
  }),
};

// ---------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------

const DESCRIPTION = `
REST API of Shelf, a book library. JSON in, JSON out.

**Sessions.** Signing in sets an \`HttpOnly\` cookie named \`${config.session.cookieName}\`; there are no bearer tokens. To use *Try it out* on an endpoint that needs a session, run **Auth → Sign in** first: the browser keeps the cookie and sends it with the following requests. (The *Authorize* dialog cannot do this, because scripts may not set an \`HttpOnly\` cookie.)

**Origin check.** Requests that change state are refused with \`403\` if their \`Origin\` header is not the web app's. Browsers always send that header, so open this page through the web app's address (it serves \`/api\` too) to try such requests; reading works from anywhere.

**Errors.** Every response that is not 2xx has the body \`{ "error": { "code", "message", "details?" } }\`. \`code\` is stable and meant for programs, \`message\` for people, and \`details\` lists the offending fields of a \`VALIDATION_ERROR\`. A path that is not part of the API answers \`404 NOT_FOUND\`.

**Paging.** List endpoints return \`{ items, nextCursor, total }\`. Send \`nextCursor\` back as \`cursor\`, with the same filters, until it is \`null\`.
`.trim();

export const openApiDocument: OpenApiDocument = {
  openapi: '3.1.0',
  info: { title: 'Shelf API', version, description: DESCRIPTION },
  // Relative, so the document is right behind any proxy or host name.
  servers: [{ url: '/', description: 'This server' }],
  tags: [
    { name: TAGS.system, description: 'Operational endpoints.' },
    { name: TAGS.auth, description: 'Accounts and sessions.' },
    {
      name: TAGS.books,
      description: 'The library. Anyone can read; signed-in users suggest books.',
    },
    { name: TAGS.moderation, description: 'Approving and rejecting suggested books.' },
    { name: TAGS.favourites, description: "The caller's private list of favourite books." },
    { name: TAGS.shelves, description: "The caller's private reading shelves." },
    { name: TAGS.collections, description: 'Private groups of books a reader makes.' },
    { name: TAGS.recommendations, description: 'Books to read next.' },
    { name: TAGS.reviews, description: 'Star ratings, reviews and the reply threads under them.' },
    { name: TAGS.catalog, description: 'Read-only lookups that feed filters and the book form.' },
    { name: TAGS.users, description: 'Roles, managed by admins.' },
  ],
  paths,
  components: {
    securitySchemes: {
      [SESSION]: {
        type: 'apiKey',
        in: 'cookie',
        name: config.session.cookieName,
        description: 'Session cookie set by register and login.',
      },
    },
    parameters: pathParameters,
    schemas: responseSchemas,
  },
};
