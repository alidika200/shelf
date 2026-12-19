import {
  BOOK_STATUSES,
  ERROR_STATUS,
  LIMITS,
  ROLES,
  SHELF_STATUSES,
  type ApiError,
  type Author,
  type Book,
  type BookCollectionsResponse,
  type BookPermissions,
  type Collection,
  type CollectionWithCount,
  type FavouriteResponse,
  type FieldError,
  type Genre,
  type GenreWithCount,
  type HealthResponse,
  type ListResponse,
  type ManagedUser,
  type Page,
  type Preferences,
  type RecommendationReason,
  type RecommendationsResponse,
  type Review,
  type ReviewReply,
  type SessionResponse,
  type ShelfCounts,
  type ShelfResponse,
  type User,
} from '@book-library/shared';
import type { JsonSchema } from './openapi.types.js';

/**
 * Response bodies, as JSON Schema.
 *
 * The response models in `shared/src/models.ts` are TypeScript interfaces,
 * which do not exist at run time, so unlike the request schemas these have to
 * be written by hand. Two things keep them honest:
 *
 *  - `object<T>()` takes exactly the keys of the interface it documents, so
 *    adding, removing or renaming a field there stops this file compiling;
 *  - every object is closed (`additionalProperties: false`, all keys required)
 *    and `tests/openapi.test.ts` validates real responses against these
 *    schemas, which catches a wrong type or a field the server sends but the
 *    interface does not declare.
 */

const ref = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` });

const nullable = (schema: JsonSchema): JsonSchema => ({ anyOf: [schema, { type: 'null' }] });

/** A closed object with one schema for every key of `T`, all of them required. */
function object<T>(properties: Record<keyof T & string, JsonSchema>, description?: string) {
  return {
    type: 'object',
    ...(description ? { description } : {}),
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  } satisfies JsonSchema;
}

const string: JsonSchema = { type: 'string' };
const boolean: JsonSchema = { type: 'boolean' };
const uuid: JsonSchema = { type: 'string', format: 'uuid' };
const timestamp: JsonSchema = {
  type: 'string',
  format: 'date-time',
  description: 'ISO 8601, UTC.',
};
const count: JsonSchema = { type: 'integer', minimum: 0 };

const page = (item: JsonSchema) =>
  object<Page<unknown>>({
    items: { type: 'array', items: item },
    nextCursor: {
      ...nullable(string),
      description:
        'Opaque. Pass back unchanged as `cursor`, with the same filters, for the next page. `null` on the last page.',
    },
    total: { ...count, description: 'Records matching the filters, across all pages.' },
  });

const list = (item: JsonSchema) =>
  object<ListResponse<unknown>>({ items: { type: 'array', items: item } });

const genreProperties = { id: uuid, name: string, slug: string };

const userProperties = {
  id: uuid,
  email: { type: 'string', format: 'email' },
  name: string,
  role: { type: 'string', enum: [...ROLES] },
} satisfies Record<keyof User, JsonSchema>;

const shelf = nullable({ type: 'string', enum: [...SHELF_STATUSES] });

export const responseSchemas = {
  User: object<User>(userProperties),

  ManagedUser: object<ManagedUser>({
    ...userProperties,
    createdAt: timestamp,
    canChangeRole: { type: 'boolean', description: 'False for admins, whose role is fixed.' },
  }),

  Author: object<Author>({ id: uuid, name: string }),

  Genre: object<Genre>(genreProperties),

  GenreWithCount: object<GenreWithCount>({
    ...genreProperties,
    bookCount: { ...count, description: 'Books in this genre.' },
  }),

  // `createdBy` on a book and `author` on a review or reply share this shape.
  PersonSummary: object<Book['createdBy']>(
    { id: uuid, name: string },
    'The public part of a user: never the email address.',
  ),

  BookPermissions: object<BookPermissions>(
    { canEdit: boolean, canDelete: boolean, canReview: boolean },
    'What the caller may do with this book. `canReview` means approving or rejecting it.',
  ),

  ContentPermissions: object<Review['permissions']>(
    { canDelete: boolean },
    'What the caller may do with this review or reply. True for its author and for admins.',
  ),

  ReviewReply: object<ReviewReply>({
    id: uuid,
    body: string,
    author: ref('PersonSummary'),
    createdAt: timestamp,
    permissions: ref('ContentPermissions'),
  }),

  Review: object<Review>({
    id: uuid,
    rating: { type: 'integer', minimum: LIMITS.rating.min, maximum: LIMITS.rating.max },
    body: nullable(string),
    author: ref('PersonSummary'),
    createdAt: timestamp,
    updatedAt: { ...timestamp, description: 'Changes when the author replaces their review.' },
    permissions: ref('ContentPermissions'),
    replies: {
      type: 'array',
      items: ref('ReviewReply'),
      description: 'The whole thread under this review, oldest first.',
    },
  }),

  Book: object<Book>({
    id: uuid,
    title: string,
    description: nullable(string),
    coverUrl: {
      ...nullable({ type: 'string', format: 'uri' }),
      description: 'Absolute URL. The image may still fail to load.',
    },
    publishedYear: nullable({ type: 'integer' }),
    authors: { type: 'array', items: ref('Author'), description: 'In the order entered.' },
    genres: { type: 'array', items: ref('Genre'), description: 'Sorted by name.' },
    createdBy: ref('PersonSummary'),
    createdAt: timestamp,
    updatedAt: timestamp,
    status: {
      type: 'string',
      enum: [...BOOK_STATUSES],
      description: 'Only `APPROVED` books are public.',
    },
    rejectionReason: {
      ...nullable(string),
      description: 'Filled in only for the submitter, volunteers and admins.',
    },
    permissions: ref('BookPermissions'),
    isFavourite: {
      type: 'boolean',
      description: 'Whether the caller has favourited this book. Always false for guests.',
    },
    averageRating: {
      ...nullable({ type: 'number', minimum: LIMITS.rating.min, maximum: LIMITS.rating.max }),
      description: 'Mean of all ratings to one decimal place, or `null` with no reviews.',
    },
    reviewCount: count,
    myReview: {
      ...nullable(ref('Review')),
      description: "The caller's own review of this book. Always `null` for guests.",
    },
    myShelf: {
      ...shelf,
      description: "The caller's shelf holding this book. Always `null` for guests.",
    },
    myCollections: {
      type: 'array',
      items: ref('Collection'),
      description: "The caller's collections holding this book, by name. Always empty for guests.",
    },
  }),

  BookPage: page(ref('Book')),
  Collection: object<Collection>({ id: uuid, name: string }),

  CollectionWithCount: object<CollectionWithCount>({ id: uuid, name: string, bookCount: count }),

  CollectionList: list(ref('CollectionWithCount')),

  BookCollectionsResponse: object<BookCollectionsResponse>({
    shelf,
    collections: { type: 'array', items: ref('Collection') },
  }),

  BookList: list(ref('Book')),
  RecommendationReason: object<RecommendationReason>({
    type: { type: 'string', enum: ['author', 'genre', 'popular'] },
    name: { ...nullable(string), description: 'The author or genre the caller likes.' },
  }),

  RecommendationsResponse: object<RecommendationsResponse>({
    personalised: {
      type: 'boolean',
      description: 'False when the list is simply popular books, for guests and new readers.',
    },
    items: { type: 'array', items: ref('Book') },
    reasons: {
      type: 'object',
      additionalProperties: ref('RecommendationReason'),
      description: 'Why each book is in the list, by book id.',
    },
    booksNeeded: {
      ...count,
      description: 'Books the caller still has to like before the list becomes personal.',
    },
  }),

  Preferences: object<Preferences>({ genreIds: { type: 'array', items: uuid } }),
  UserPage: page(ref('ManagedUser')),
  ReviewPage: page(ref('Review')),
  GenreList: list(ref('GenreWithCount')),
  AuthorList: list(ref('Author')),

  SessionResponse: object<SessionResponse>({
    user: { ...nullable(ref('User')), description: '`null` when nobody is signed in.' },
  }),

  FavouriteResponse: object<FavouriteResponse>({ isFavourite: boolean }),

  ShelfResponse: object<ShelfResponse>({ shelf }),

  ShelfCounts: object<ShelfCounts>({
    wantToRead: count,
    reading: count,
    read: count,
    total: count,
  }),

  HealthResponse: object<HealthResponse>({ status: { type: 'string', const: 'ok' } }),

  FieldError: object<FieldError>({
    path: {
      type: 'string',
      description: 'Dot path of the offending request field, e.g. `title` or `authors.0`.',
    },
    message: string,
  }),

  // Not built with `object()`: `details` is the one optional key in the API.
  ApiError: {
    type: 'object',
    description: 'Body of every response that is not 2xx.',
    properties: {
      error: {
        type: 'object',
        properties: {
          code: { type: 'string', enum: Object.keys(ERROR_STATUS) },
          message: { type: 'string', description: 'Readable, and safe to show to the user.' },
          details: {
            type: 'array',
            items: ref('FieldError'),
            description: 'Present only for `VALIDATION_ERROR`.',
          },
        } satisfies Record<keyof ApiError['error'], JsonSchema>,
        required: ['code', 'message'],
        additionalProperties: false,
      },
    },
    required: ['error'],
    additionalProperties: false,
  },
} satisfies Record<string, JsonSchema>;

export type ResponseSchemaName = keyof typeof responseSchemas;

export const responseRef = (name: ResponseSchemaName): JsonSchema => ref(name);
