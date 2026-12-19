import { LIMITS, type BookSort } from '@book-library/shared';

export interface Filters {
  q: string;
  genres: string[];
  yearFrom: string;
  yearTo: string;
  authorId: string;
  authorName: string;
  mine: boolean;
  favourites: boolean;
  sort: BookSort;
}

export function readFilters(params: URLSearchParams): Filters {
  const q = (params.get('q') ?? '').trim().slice(0, LIMITS.searchQuery.max);
  const sort = params.get('sort');
  return {
    q,
    genres: [...new Set(params.get('genres')?.split(',').filter(Boolean))],
    yearFrom: params.get('yearFrom') ?? '',
    yearTo: params.get('yearTo') ?? '',
    authorId: params.get('authorId') ?? '',
    authorName: params.get('authorName') ?? '',
    mine: params.get('mine') === 'true',
    favourites: params.get('favourites') === 'true',
    sort:
      sort === 'newest' || sort === 'title' || sort === 'year' || sort === 'rating'
        ? sort
        : q
          ? 'relevance'
          : 'newest',
  };
}

export function searchParams(filters: Filters) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.genres.length) params.set('genres', filters.genres.join(','));
  if (filters.authorId) params.set('authorId', filters.authorId);
  if (filters.yearFrom) params.set('yearFrom', filters.yearFrom);
  if (filters.yearTo) params.set('yearTo', filters.yearTo);
  if (filters.mine) params.set('mine', 'true');
  if (filters.favourites) params.set('favourites', 'true');
  if (filters.sort !== (filters.q ? 'relevance' : 'newest')) params.set('sort', filters.sort);
  return params;
}

export function catalogParams(filters: Filters) {
  const params = searchParams(filters);
  // Carry the label in a shareable link. Only the ID goes to the API.
  if (filters.authorId && filters.authorName) params.set('authorName', filters.authorName);
  return params;
}
