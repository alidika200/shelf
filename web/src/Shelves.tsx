import { useRef } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { BookOpen, Bookmark, BookMarked, CircleCheck, Library } from 'lucide-react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { bookList, session, shelfCounts } from './api';
import { BookCard } from './catalog/BookCard';
import { CatalogPager } from './catalog/CatalogPager';
import { BackLink, Loading, Problem } from './components/Feedback';
import { shelfLabels } from './components/ShelfControl';

const shelves = [
  { key: 'any', label: 'All books', count: 'total', icon: Library },
  { key: 'want-to-read', label: shelfLabels.WANT_TO_READ, count: 'wantToRead', icon: Bookmark },
  { key: 'reading', label: shelfLabels.READING, count: 'reading', icon: BookOpen },
  { key: 'read', label: shelfLabels.READ, count: 'read', icon: CircleCheck },
] as const;

export default function Shelves() {
  const viewer = useQuery(session);
  const { pathname, search } = useLocation();
  if (viewer.isPending) return <Loading />;
  if (viewer.isError) return <Problem error={viewer.error} retry={viewer.refetch} />;
  if (!viewer.data) return <Navigate to="/login" state={{ returnTo: pathname + search }} replace />;
  return <ReadingList viewerId={viewer.data.id} />;
}

function ReadingList({ viewerId }: { viewerId: string }) {
  const [params] = useSearchParams();
  const selected = shelves.find((shelf) => shelf.key === params.get('shelf')) ?? shelves[0];
  const counts = useQuery(shelfCounts(viewerId));
  const books = useInfiniteQuery(bookList(`shelf=${selected.key}`, viewerId));
  const items = books.data?.pages.flatMap((page) => page.items);
  const list = useRef<HTMLUListElement>(null);

  return (
    <section className="wrap subpage shelves">
      <title>My shelves · Shelf</title>
      <BackLink />
      <h1>My shelves</h1>
      <p className="muted">Keep track of your reading here. Your shelves are private.</p>
      <nav className="shelf-tabs" aria-label="Reading shelves">
        {shelves.map(({ key, label, count, icon: Icon }) => (
          <Link
            key={key}
            to={key === 'any' ? '/shelves' : `/shelves?shelf=${key}`}
            aria-current={selected.key === key ? 'page' : undefined}
            preventScrollReset
          >
            <Icon size={20} aria-hidden />
            {label} <span>{counts.data?.[count] ?? '–'}</span>
          </Link>
        ))}
      </nav>
      {counts.isError && <Problem error={counts.error} retry={counts.refetch} />}
      {books.isPending && <Loading label="Loading your books…" />}
      {items?.length === 0 && (
        <div className="empty">
          <BookMarked size={36} aria-hidden />
          <h2>
            {selected.key === 'any' ? 'Your shelves are empty' : 'No books on this shelf yet'}
          </h2>
          <p>Choose a reading shelf on a book to add it here.</p>
          <Link to="/library" className="button primary">
            Browse the library
          </Link>
        </div>
      )}
      {!!items?.length && (
        <>
          <h2 className="visually-hidden" id="shelf-heading">
            {selected.label}
          </h2>
          <ul className="book-list grid" ref={list} aria-labelledby="shelf-heading">
            {items.map((book, index) => (
              <BookCard key={book.id} book={book} eager={index < 6} signedIn />
            ))}
          </ul>
        </>
      )}
      <CatalogPager books={books} list={list} resetKey={selected.key} />
    </section>
  );
}
