import { infiniteQueryOptions, QueryClient, queryOptions } from '@tanstack/react-query';
import type {
  ApiError,
  AssignableRole,
  Author,
  Book,
  BookInput,
  BookCollectionsResponse,
  Collection,
  CollectionWithCount,
  FavouriteResponse,
  GenreWithCount,
  ListResponse,
  ManagedUser,
  Page,
  Preferences,
  User,
  LoginInput,
  RecommendationsResponse,
  RegisterInput,
  RejectBookInput,
  ReplyInput,
  Review,
  ReviewInput,
  ReviewReply,
  ShelfCounts,
  ShelfResponse,
  ShelfStatus,
} from '@book-library/shared';

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly problem: ApiError['error'],
  ) {
    super(problem.message);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok && data?.error?.message) {
    throw new RequestError(response.status, data.error);
  }
  // A proxy may return an HTML loading or error page while the server starts.
  if (!response.ok || data === null)
    throw new Error('The library is temporarily unavailable. Please try again.');
  return data;
}

function reviewPath(bookId: string, reviewId?: string) {
  const path = `books/${encodeURIComponent(bookId)}/reviews`;
  return reviewId ? `${path}/${encodeURIComponent(reviewId)}` : path;
}

export const api = {
  login: (input: LoginInput) =>
    request<{ user: User }>('auth/login', { method: 'POST', body: JSON.stringify(input) }),
  register: (input: RegisterInput) =>
    request<{ user: User }>('auth/register', { method: 'POST', body: JSON.stringify(input) }),
  logout: () => request<void>('auth/logout', { method: 'POST' }),
  setPreferences: (genreIds: string[]) =>
    request<Preferences>('preferences', { method: 'PUT', body: JSON.stringify({ genreIds }) }),
  users: (term: string, cursor: string | null, signal: AbortSignal) => {
    const params = new URLSearchParams();
    if (term) params.set('q', term);
    if (cursor) params.set('cursor', cursor);
    return request<Page<ManagedUser>>(params.size ? `users?${params}` : 'users', { signal });
  },
  changeRole: (id: string, role: AssignableRole) =>
    request<ManagedUser>(`users/${encodeURIComponent(id)}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
    }),
  books: (filters: string, cursor: string | null, signal: AbortSignal) => {
    const params = new URLSearchParams(filters);
    if (cursor) params.set('cursor', cursor);
    return request<Page<Book>>(params.size ? `books?${params}` : 'books', { signal });
  },
  similar: (title: string, signal: AbortSignal) =>
    request<ListResponse<Book>>(`books/similar?${new URLSearchParams({ title })}`, { signal }),
  create: (input: BookInput) =>
    request<Book>('books', { method: 'POST', body: JSON.stringify(input) }),
  approve: (id: string) =>
    request<Book>(`books/${encodeURIComponent(id)}/approve`, { method: 'POST' }),
  reject: (id: string, input: RejectBookInput) =>
    request<Book>(`books/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  update: (id: string, input: BookInput) =>
    request<Book>(`books/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  remove: (id: string) => request<void>(`books/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  setFavourite: (id: string, favourite: boolean) =>
    request<FavouriteResponse>(`books/${encodeURIComponent(id)}/favourite`, {
      method: favourite ? 'PUT' : 'DELETE',
    }),
  setShelf: (id: string, shelf: ShelfStatus | null) =>
    request<ShelfResponse>(
      `books/${encodeURIComponent(id)}/shelf`,
      shelf ? { method: 'PUT', body: JSON.stringify({ shelf }) } : { method: 'DELETE' },
    ),
  createCollection: (name: string) =>
    request<Collection>('collections', { method: 'POST', body: JSON.stringify({ name }) }),
  renameCollection: (id: string, name: string) =>
    request<Collection>(`collections/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ name }),
    }),
  deleteCollection: (id: string) =>
    request<void>(`collections/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  setBookCollections: (id: string, collectionIds: string[]) =>
    request<BookCollectionsResponse>(`books/${encodeURIComponent(id)}/collections`, {
      method: 'PUT',
      body: JSON.stringify({ collectionIds }),
    }),
  reviews: (bookId: string, cursor: string | null, signal: AbortSignal) => {
    const query = cursor ? '?' + new URLSearchParams({ cursor }) : '';
    return request<Page<Review>>(reviewPath(bookId) + query, { signal });
  },
  saveReview: (bookId: string, input: ReviewInput) =>
    request<Review>(reviewPath(bookId, 'mine'), { method: 'PUT', body: JSON.stringify(input) }),
  removeReview: (bookId: string, reviewId: string) =>
    request<void>(reviewPath(bookId, reviewId), { method: 'DELETE' }),
  addReply: (bookId: string, reviewId: string, input: ReplyInput) =>
    request<ReviewReply>(`${reviewPath(bookId, reviewId)}/replies`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  removeReply: (bookId: string, reviewId: string, replyId: string) =>
    request<void>(`${reviewPath(bookId, reviewId)}/replies/${encodeURIComponent(replyId)}`, {
      method: 'DELETE',
    }),
};

export const session = queryOptions({
  queryKey: ['session'],
  queryFn: async ({ signal }) => (await request<{ user: User | null }>('auth/me', { signal })).user,
});

export const genres = queryOptions({
  queryKey: ['genres'],
  queryFn: async ({ signal }) =>
    (await request<{ items: GenreWithCount[] }>('genres', { signal })).items,
  staleTime: 5 * 60_000,
});

export const authors = (name: string) =>
  queryOptions({
    queryKey: ['authors', name],
    queryFn: async ({ signal }) =>
      (
        await request<{ items: Author[] }>(
          `authors?${new URLSearchParams({ q: name, limit: '8' })}`,
          { signal },
        )
      ).items,
  });

// All catalog lists refresh together after edits. Viewer-specific data never crosses accounts.
export const bookList = (filters: string, viewer?: string) =>
  infiniteQueryOptions({
    queryKey: ['books', 'catalog', viewer, 'list', filters],
    queryFn: ({ pageParam, signal }) => api.books(filters, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

type Picks = RecommendationsResponse;
const isPicks = ({ queryKey }: { queryKey: readonly unknown[] }) =>
  queryKey[1] === 'catalog' && queryKey[3] === 'recommendations';

/**
 * Refreshes everything that shows a book after the reader favourites it or adds
 * it to their books, except a list of personal picks. The server leaves known
 * books out of that list, so refetching would pull the book, and everything
 * around it, from under the reader's finger. The pick is updated in place and
 * the list is renewed on their next visit to the page.
 */
export async function refreshAfterSaving(client: QueryClient, id: string, change: Partial<Book>) {
  const onScreen = (query: { queryKey: readonly unknown[]; state: { data?: unknown } }) =>
    isPicks(query) && !!(query.state.data as Picks | undefined)?.personalised;

  client.setQueriesData<Picks>(
    { queryKey: ['books', 'catalog'], predicate: onScreen },
    (picks) =>
      picks && {
        ...picks,
        items: picks.items.map((book) => (book.id === id ? { ...book, ...change } : book)),
      },
  );
  await Promise.all([
    client.invalidateQueries({ queryKey: ['books'], predicate: (query) => !onScreen(query) }),
    client.invalidateQueries({ queryKey: ['books'], predicate: onScreen, refetchType: 'none' }),
  ]);
}

export const recommendations = (viewer?: string) =>
  queryOptions({
    queryKey: ['books', 'catalog', viewer, 'recommendations'],
    queryFn: ({ signal }) => request<RecommendationsResponse>('recommendations', { signal }),
    retry: false,
  });

export const preferences = (viewer: string) =>
  queryOptions({
    queryKey: ['books', 'preferences', viewer],
    queryFn: ({ signal }) => request<Preferences>('preferences', { signal }),
  });

export const relatedBooks = (id: string, viewer?: string) =>
  queryOptions({
    queryKey: ['books', 'catalog', viewer, 'related', id],
    queryFn: ({ signal }) =>
      request<ListResponse<Book>>(`books/${encodeURIComponent(id)}/related`, { signal }),
    retry: false,
  });

export const bookDetails = (id: string, viewer?: string) =>
  queryOptions({
    queryKey: ['books', 'detail', viewer, id],
    queryFn: ({ signal }) => request<Book>(`books/${encodeURIComponent(id)}`, { signal }),
  });

export const shelfCounts = (viewer: string) =>
  queryOptions({
    queryKey: ['books', 'shelves', viewer],
    queryFn: ({ signal }) => request<ShelfCounts>('shelves', { signal }),
  });

// Updating a book or signing out also refreshes or removes private collection data.
export const collections = (viewer: string) =>
  queryOptions({
    queryKey: ['books', 'collections', viewer],
    queryFn: async ({ signal }) =>
      (await request<ListResponse<CollectionWithCount>>('collections', { signal })).items,
  });

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (failures, error) =>
          failures < 1 && !(error instanceof RequestError && error.status < 500),
      },
    },
  });
}

export function changeSession(client: QueryClient, user: User | null) {
  void client.cancelQueries({ queryKey: session.queryKey });
  client.setQueryData(session.queryKey, user);
  client.removeQueries({ queryKey: ['books'] });
  client.removeQueries({ queryKey: ['people'] });
}

export function errorText(error: unknown) {
  if (error instanceof RequestError) return error.message;
  return 'We couldn’t reach the library. Check your connection and try again.';
}
