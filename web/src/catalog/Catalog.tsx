import { useCallback, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  ArrowDownWideNarrow,
  BookOpen,
  ChevronDown,
  Grid2x2,
  List,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { Book, BookSort } from '@book-library/shared';
import { api, genres, RequestError, session } from '../api';
import { Cover } from '../components/Cover';
import { FavouriteButton } from '../components/FavouriteButton';
import { Rating } from '../components/Rating';
import { StatusBadge } from '../components/StatusBadge';
import { Loading, Problem } from '../components/Feedback';
import { SearchBanner } from './SearchBanner';
import { FilterDialog } from './FilterDialog';
import { catalogParams, readFilters, searchParams, type Filters } from './filters';

function BookCard({ book, eager, signedIn }: { book: Book; eager: boolean; signedIn: boolean }) {
  const { search } = useLocation();
  return (
    <li>
      <Link className="book-card" to={`/books/${book.id}`} state={{ libraryUrl: `/${search}` }}>
        <Cover book={book} eager={eager} />
        <div className="book-caption">
          <h3 title={book.title}>{book.title}</h3>
          <p>{book.authors.map((a) => a.name).join(', ')}</p>
          {book.status === 'APPROVED' ? (
            <Rating book={book} />
          ) : (
            <StatusBadge status={book.status} />
          )}
          <div className="book-meta">
            {book.publishedYear && <span>{book.publishedYear}</span>}
            {book.genres.slice(0, 3).map((g) => (
              <span key={g.id}>{g.name}</span>
            ))}
          </div>
        </div>
      </Link>
      {signedIn && book.status === 'APPROVED' && <FavouriteButton book={book} compact />}
    </li>
  );
}

function ActiveFilters({
  filters,
  update,
}: {
  filters: Filters;
  update: (change: Partial<Filters>) => void;
}) {
  const { data } = useQuery({ ...genres, enabled: filters.genres.length > 0 });
  const tags = filters.genres.map((slug) => ({
    label: data?.find((g) => g.slug === slug)?.name ?? slug.replaceAll('-', ' '),
    clear: () => update({ genres: filters.genres.filter((g) => g !== slug) }),
  }));
  if (filters.authorId)
    tags.push({
      label: filters.authorName || 'Selected author',
      clear: () => update({ authorId: '', authorName: '' }),
    });
  if (filters.yearFrom || filters.yearTo)
    tags.push({
      label:
        filters.yearFrom && filters.yearTo
          ? `${filters.yearFrom}–${filters.yearTo}`
          : filters.yearFrom
            ? `From ${filters.yearFrom}`
            : `Through ${filters.yearTo}`,
      clear: () => update({ yearFrom: '', yearTo: '' }),
    });
  if (filters.mine) tags.push({ label: 'Added by me', clear: () => update({ mine: false }) });
  if (filters.favourites)
    tags.push({ label: 'My favourites', clear: () => update({ favourites: false }) });
  if (!tags.length) return null;
  return (
    <div className="filter-tags">
      {tags.map((tag) => (
        <button
          type="button"
          key={tag.label}
          className="chip"
          aria-label={`Remove ${tag.label}`}
          onClick={tag.clear}
        >
          {tag.label}
          <X />
        </button>
      ))}
      <button
        type="button"
        className="text-link"
        onClick={() =>
          update({
            authorId: '',
            authorName: '',
            yearFrom: '',
            yearTo: '',
            genres: [],
            mine: false,
            favourites: false,
          })
        }
      >
        Clear filters
      </button>
    </div>
  );
}

function savedLayout() {
  try {
    return window.localStorage.getItem('shelf-layout') === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

export function Catalog() {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const [filterOpen, setFilterOpen] = useState(false);
  const [view, setView] = useState(savedLayout);
  const viewer = useQuery(session);
  const user = viewer.data;
  const personal = filters.mine || filters.favourites;
  const title = filters.favourites ? 'My favourites' : filters.mine ? 'My books' : 'All books';
  const favouritesOnly =
    filters.favourites &&
    !filters.mine &&
    !filters.q &&
    !filters.genres.length &&
    !filters.authorId &&
    !filters.yearFrom &&
    !filters.yearTo;
  const query = searchParams(filters).toString();
  const books = useInfiniteQuery({
    queryKey: ['books', 'catalog', user?.id, query],
    queryFn: ({ pageParam, signal }) => api.books(query, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: !viewer.isPending && (!personal || !!user),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === user?.id && !personal ? keepPreviousData(previous) : undefined,
  });
  const items = books.data?.pages.flatMap((page) => page.items);
  const count = books.data?.pages[0]?.total;
  const needsLogin =
    (personal && user === null) ||
    (books.error instanceof RequestError && books.error.problem.code === 'UNAUTHENTICATED');

  const update = (changes: Partial<Filters>) =>
    setParams(catalogParams({ ...filters, ...changes }), { preventScrollReset: true });
  const search = useCallback(
    (q: string) => {
      const current = readFilters(params);
      if (q === current.q) return;
      const sort =
        current.sort === 'relevance' || current.sort === 'newest'
          ? q
            ? 'relevance'
            : 'newest'
          : current.sort;
      setParams(catalogParams({ ...current, q, sort }), {
        replace: true,
        preventScrollReset: true,
      });
    },
    [params, setParams],
  );

  function layout(value: string) {
    setView(value);
    try {
      window.localStorage.setItem('shelf-layout', value);
    } catch {
      // The layout remains usable when the browser blocks persistent storage.
    }
  }

  return (
    <div className="wrap catalog">
      <title>Shelf · Book library</title>
      <SearchBanner query={filters.q} onSearch={search} />
      <section aria-label="Book collection">
        <div className="catalog-bar">
          <h2>
            {filters.q ? 'Search results' : title}
            {count !== undefined && !needsLogin && <span aria-live="polite">{count}</span>}
          </h2>
          <div className="catalog-controls">
            <button
              type="button"
              className="button outline compact"
              onClick={() => setFilterOpen(true)}
            >
              <SlidersHorizontal />
              Filters
            </button>
            <label className="sort">
              <ArrowDownWideNarrow size={18} aria-hidden />
              <select
                aria-label="Sort books"
                value={filters.sort}
                onChange={(event) => update({ sort: event.target.value as BookSort })}
              >
                {filters.q && <option value="relevance">Relevance</option>}
                <option value="newest">Recently added</option>
                <option value="title">Title A–Z</option>
                <option value="year">Year published</option>
                <option value="rating">Highest rated</option>
              </select>
              <ChevronDown size={16} aria-hidden />
            </label>
            <div className="view-control" role="group" aria-label="Display books">
              <button
                type="button"
                aria-label="Grid view"
                aria-pressed={view === 'grid'}
                onClick={() => layout('grid')}
              >
                <Grid2x2 />
              </button>
              <button
                type="button"
                aria-label="List view"
                aria-pressed={view === 'list'}
                onClick={() => layout('list')}
              >
                <List />
              </button>
            </div>
          </div>
        </div>
        <ActiveFilters filters={filters} update={update} />
        {filterOpen && (
          <FilterDialog
            signedIn={!!user}
            current={filters}
            close={() => setFilterOpen(false)}
            apply={(draft) => {
              update(draft);
              setFilterOpen(false);
            }}
          />
        )}
        {personal && viewer.isError ? (
          <Problem error={viewer.error} retry={viewer.refetch} />
        ) : needsLogin ? (
          <div className="empty">
            <h3>
              {filters.favourites
                ? 'Sign in to see your favourites.'
                : 'Sign in to see the books you’ve added.'}
            </h3>
            <Link className="button primary" to="/login" state={{ returnTo: `/?${params}` }}>
              Sign in
            </Link>
          </div>
        ) : (
          <>
            {books.isPending && (
              <div className="loading-grid">
                <Loading label="Loading books…" />
                <div className="grid" aria-hidden>
                  {Array.from({ length: 6 }, (_, i) => (
                    <div key={i} className="skeleton" />
                  ))}
                </div>
              </div>
            )}
            {items?.length === 0 && (
              <div className="empty">
                <BookOpen size={36} />
                {favouritesOnly ? (
                  <>
                    <h3>No favourites yet</h3>
                    <p>Use the heart on a book to save it here.</p>
                  </>
                ) : (
                  <>
                    <h3>{filters.mine && !filters.q ? 'No books here yet' : 'No books found'}</h3>
                    <p>Try a different search or change your filters.</p>
                  </>
                )}
                <Link to="/" className="button outline">
                  Browse all books
                </Link>
              </div>
            )}
            {!!items?.length && (
              <ul className={`book-list ${view}`} aria-busy={books.isPlaceholderData}>
                {items.map((book, index) => (
                  <BookCard book={book} key={book.id} eager={index < 6} signedIn={!!user} />
                ))}
              </ul>
            )}
            {books.isError && (
              <Problem
                error={books.error}
                retry={books.isFetchNextPageError ? books.fetchNextPage : books.refetch}
              />
            )}
            {books.hasNextPage && !books.isError && (
              <div className="load-more">
                <button
                  type="button"
                  disabled={books.isFetching}
                  className="button outline"
                  onClick={() => books.fetchNextPage()}
                >
                  {books.isFetchingNextPage ? 'Loading…' : 'Load more'}
                  <ChevronDown />
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
