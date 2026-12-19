import { QueryClient, queryOptions } from '@tanstack/react-query';
import type {
  ApiError,
  Author,
  Book,
  BookInput,
  FavouriteResponse,
  GenreWithCount,
  Page,
  User,
  LoginInput,
  RegisterInput,
  RejectBookInput,
  ReplyInput,
  Review,
  ReviewInput,
  ReviewReply,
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
  books: (filters: string, cursor: string | null, signal: AbortSignal) => {
    const params = new URLSearchParams(filters);
    if (cursor) params.set('cursor', cursor);
    return request<Page<Book>>(`books?${params}`, { signal });
  },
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

// Permissions in a book response belong to the viewer who fetched it.
export const bookDetails = (id: string, viewer?: string) =>
  queryOptions({
    queryKey: ['books', 'detail', viewer, id],
    queryFn: ({ signal }) => request<Book>(`books/${encodeURIComponent(id)}`, { signal }),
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
}

export function errorText(error: unknown) {
  if (error instanceof RequestError) return error.message;
  return 'We couldn’t reach the library. Check your connection and try again.';
}
