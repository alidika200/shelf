/**
 * Response shapes of the API. Kept as plain interfaces: the server produces
 * them and the web app only reads them, so neither side needs to parse them.
 */

export const ROLES = ['USER', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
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
  /** Computed for the viewer making the request. */
  permissions: BookPermissions;
  /** Whether the signed-in viewer has favourited this book. Always false for guests. */
  isFavourite: boolean;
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

export interface HealthResponse {
  status: 'ok';
}
