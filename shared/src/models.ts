/**
 * Response shapes of the API. Kept as plain interfaces: the server produces
 * them and the web app only reads them, so neither side needs to parse them.
 */

/**
 * USER adds books that wait for approval; VOLUNTEER reviews them and may edit
 * any book; ADMIN can also delete any book.
 */
export const ROLES = ['USER', 'VOLUNTEER', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Where a book is in the approval workflow. Only APPROVED books are public;
 * the others are seen by their submitter and by volunteers and admins.
 */
export const BOOK_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type BookStatus = (typeof BOOK_STATUSES)[number];

/**
 * The personal shelves a signed-in reader can place a catalogue book on. A
 * book is on at most one of a reader's shelves at a time.
 */
export const SHELF_STATUSES = ['WANT_TO_READ', 'READING', 'READ'] as const;
export type ShelfStatus = (typeof SHELF_STATUSES)[number];

/**
 * Roles an admin can hand out. ADMIN is left out on purpose: admins are created
 * by the seed, never through the API.
 */
export const ASSIGNABLE_ROLES = ['USER', 'VOLUNTEER'] as const satisfies readonly Role[];
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

/** A user as listed on the admin's user page. */
export interface ManagedUser extends User {
  /** ISO 8601, UTC. */
  createdAt: string;
  /** False for admin accounts, whose role is fixed. */
  canChangeRole: boolean;
}

export interface Author {
  id: string;
  name: string;
}

export interface Genre {
  id: string;
  name: string;
  slug: string;
}

export interface GenreWithCount extends Genre {
  bookCount: number;
}

export interface BookPermissions {
  canEdit: boolean;
  canDelete: boolean;
  /** Whether the viewer may approve or reject the book (volunteers and admins). */
  canReview: boolean;
}

export interface ReviewReply {
  id: string;
  body: string;
  author: { id: string; name: string };
  /** ISO 8601, UTC. */
  createdAt: string;
  /** Computed for the viewer: the author and admins may delete. */
  permissions: { canDelete: boolean };
}

export interface Review {
  id: string;
  /** Whole number from 1 to 5. */
  rating: number;
  body: string | null;
  author: { id: string; name: string };
  /** ISO 8601, UTC. */
  createdAt: string;
  /** ISO 8601, UTC. Changes when the author replaces their review. */
  updatedAt: string;
  /** Computed for the viewer: the author and admins may delete. */
  permissions: { canDelete: boolean };
  /** The thread under this review, oldest first. */
  replies: ReviewReply[];
}

/** A group of books a reader made for themselves. Private to that reader. */
export interface Collection {
  id: string;
  name: string;
}

export interface CollectionWithCount extends Collection {
  bookCount: number;
}

export interface Book {
  id: string;
  title: string;
  description: string | null;
  /** Absolute URL. The image may still fail to load, so callers need a fallback. */
  coverUrl: string | null;
  publishedYear: number | null;
  authors: Author[];
  genres: Genre[];
  createdBy: { id: string; name: string };
  /** ISO 8601, UTC. */
  createdAt: string;
  /** ISO 8601, UTC. */
  updatedAt: string;
  status: BookStatus;
  /**
   * Why a REJECTED book was turned down, if the reviewer said. Sent only to
   * the submitter and to volunteers and admins; `null` for everyone else.
   */
  rejectionReason: string | null;
  /** Computed for the viewer making the request. */
  permissions: BookPermissions;
  /** Whether the signed-in viewer has favourited this book. Always false for guests. */
  isFavourite: boolean;
  /** Mean of all ratings to one decimal place, or null when there are no reviews. */
  averageRating: number | null;
  reviewCount: number;
  /** The signed-in viewer's own review of this book, if they wrote one. */
  myReview: Review | null;
  /** The shelf the signed-in viewer has put this book on, if any. Always null for guests. */
  myShelf: ShelfStatus | null;
  /** The viewer's collections that hold this book, by name. Always empty for guests. */
  myCollections: Collection[];
}

export interface Page<T> {
  items: T[];
  /** Opaque. Pass back unchanged with the same filters; `null` on the last page. */
  nextCursor: string | null;
  /** Number of records matching the current filters, across all pages. */
  total: number;
}

export interface ListResponse<T> {
  items: T[];
}

/** Body of register and login responses, and of `GET /api/auth/me`. */
export interface SessionResponse {
  user: User | null;
}

/** Body of `PUT` and `DELETE /api/books/:id/favourite`. */
export interface FavouriteResponse {
  isFavourite: boolean;
}

/** Body of `PUT /api/books/:id/collections`: where the book is afterwards. */
export interface BookCollectionsResponse {
  shelf: ShelfStatus | null;
  collections: Collection[];
}

/** Body of `PUT` and `DELETE /api/books/:id/shelf`: the book's shelf afterwards. */
export interface ShelfResponse {
  shelf: ShelfStatus | null;
}

/**
 * Body of `GET /api/shelves`: how many books the viewer has on each shelf.
 * Counts the same books that `GET /api/books?shelf=...` lists.
 */
export interface ShelfCounts {
  wantToRead: number;
  reading: number;
  read: number;
  total: number;
}

/** Body of `GET /api/recommendations`. */
export interface RecommendationsResponse {
  /** False when the list is simply popular books, for guests and new readers. */
  personalised: boolean;
  items: Book[];
  /** Why each book is in the list, by book id. */
  reasons: Record<string, RecommendationReason>;
  /** Books the viewer still has to like before the list becomes personal. */
  booksNeeded: number;
}

export interface RecommendationReason {
  type: 'author' | 'genre' | 'popular';
  /** The author or genre the viewer likes; null for a popular book. */
  name: string | null;
}

/** Body of `GET` and `PUT /api/preferences`. */
export interface Preferences {
  genreIds: string[];
}

export interface HealthResponse {
  status: 'ok';
}
