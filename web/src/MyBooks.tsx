import { useRef } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { BookOpen, Bookmark, BookMarked, CircleCheck, Heart, Library } from 'lucide-react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { bookList, session, shelfCounts } from './api';
import { BookCard } from './catalog/BookCard';
import { CatalogPager } from './catalog/CatalogPager';
import { Collections } from './components/Collections';
import { BackLink, Loading, Problem } from './components/Feedback';
import { shelfLabels } from './components/ShelfControl';

const tabs = [
  { key: 'all', label: 'All', count: 'total', icon: Library },
  { key: 'want-to-read', label: shelfLabels.WANT_TO_READ, count: 'wantToRead', icon: Bookmark },
  { key: 'reading', label: shelfLabels.READING, count: 'reading', icon: BookOpen },
  { key: 'read', label: shelfLabels.READ, count: 'read', icon: CircleCheck },
  { key: 'favourites', label: 'Favourites', count: 'favourites', icon: Heart },
] as const;

function listParams(tab: string, collection: string | null) {
  const params = new URLSearchParams();
  if (tab !== 'all') params.set('tab', tab);
  if (collection) params.set('collection', collection);
  return params;
}

export default function MyBooks() {
  const viewer = useQuery(session);
  const { pathname, search } = useLocation();
  if (viewer.isPending) return <Loading />;
  if (viewer.isError) return <Problem error={viewer.error} retry={viewer.refetch} />;
  if (!viewer.data) return <Navigate to="/login" state={{ returnTo: pathname + search }} replace />;
  return <ReadingList viewerId={viewer.data.id} />;
}

function ReadingList({ viewerId }: { viewerId: string }) {
  const [params, setParams] = useSearchParams();
  const selected = tabs.find((tab) => tab.key === params.get('tab')) ?? tabs[0];
  const collection = params.get('collection');
  const counts = useQuery(shelfCounts(viewerId));
  const favouriteCount = useInfiniteQuery({
    ...bookList('favourites=true', viewerId),
    select: (data) => data.pages[0]?.total,
  });
  const filters = new URLSearchParams();
  if (selected.key === 'favourites') filters.set('favourites', 'true');
  else filters.set('shelf', selected.key === 'all' ? 'any' : selected.key);
  if (collection) filters.set('collection', collection);
  const query = filters.toString();
  const books = useInfiniteQuery(bookList(query, viewerId));
  const items = books.data?.pages.flatMap((page) => page.items);
  const list = useRef<HTMLUListElement>(null);

  return (
    <section className="wrap subpage shelves">
      <title>My books · Shelf</title>
      <BackLink />
      <h1>My books</h1>
      <p className="muted">
        Track your reading and find your favourites. Only you can see these lists.
      </p>
      <nav className="shelf-tabs" aria-label="My books">
        {tabs.map(({ key, label, count, icon: Icon }) => (
          <Link
            key={key}
            to={{ pathname: '/my-books', search: listParams(key, collection).toString() }}
            aria-current={selected.key === key ? 'page' : undefined}
            preventScrollReset
          >
            <Icon size={20} aria-hidden />
            {label}{' '}
            <span>
              {(count === 'favourites' ? favouriteCount.data : counts.data?.[count]) ?? '–'}
            </span>
          </Link>
        ))}
      </nav>
      {counts.isError && <Problem error={counts.error} retry={counts.refetch} />}
      <Collections
        viewerId={viewerId}
        selectedId={collection}
        select={(id) => setParams(listParams(selected.key, id), { preventScrollReset: true })}
      />
      {books.isPending && <Loading label="Loading your books…" />}
      {items?.length === 0 && (
        <div className="empty">
          <BookMarked size={36} aria-hidden />
          {collection ? (
            <>
              <h2>
                {selected.key === 'all' ? 'This collection is empty' : 'No books match this tab'}
              </h2>
              <p>Open the menu on any book and tick the collection to add it here.</p>
            </>
          ) : (
            <>
              <h2>{selected.key === 'favourites' ? 'No favourites yet' : 'No books here yet'}</h2>
              <p>
                {selected.key === 'favourites'
                  ? 'Use the heart on a book to save it here.'
                  : 'Choose a reading status on any book to add it here.'}
              </p>
            </>
          )}
          <Link to="/library" className="button primary">
            Browse the library
          </Link>
        </div>
      )}
      {!!items?.length && (
        <>
          <h2 className="visually-hidden" id="books-heading">
            {selected.label}
          </h2>
          <ul className="book-list grid" ref={list} aria-labelledby="books-heading">
            {items.map((book, index) => (
              <BookCard key={book.id} book={book} eager={index < 6} signedIn />
            ))}
          </ul>
        </>
      )}
      <CatalogPager books={books} list={list} resetKey={query} />
    </section>
  );
}
