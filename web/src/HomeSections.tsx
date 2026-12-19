import { useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUp, ChevronDown } from 'lucide-react';
import { Link } from 'react-router';
import type { Book } from '@book-library/shared';
import { bookList, genres } from './api';
import { BookCard } from './catalog/BookCard';
import { Loading, Problem } from './components/Feedback';
import { useReveal } from './motion/useReveal';

/** Sections shared by the public landing page and the signed-in home page. */

// These six illustrated shortcuts work even while the server is starting up.
const featuredGenres = [
  { slug: 'classics', name: 'Classics' },
  { slug: 'fantasy', name: 'Fantasy' },
  { slug: 'mystery', name: 'Mystery' },
  { slug: 'romance', name: 'Romance' },
  { slug: 'science-fiction', name: 'Science Fiction' },
  { slug: 'adventure', name: 'Adventure' },
];

export function GenreShelf() {
  const section = useReveal<HTMLElement>();
  const [expanded, setExpanded] = useState(false);
  const all = useQuery({ ...genres, enabled: expanded });
  const others = all.data?.filter((genre) => !featuredGenres.some((g) => g.slug === genre.slug));

  return (
    <section ref={section} className="library-section" aria-labelledby="genre-heading">
      <div className="section-heading">
        <h2 id="genre-heading">Browse by genre</h2>
        <button
          type="button"
          className="section-action"
          aria-expanded={expanded}
          aria-controls="more-genres"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show fewer' : 'All genres'}
          <ChevronDown size={17} aria-hidden />
        </button>
      </div>
      <div className="genre-tiles">
        {featuredGenres.map((genre) => (
          <Link
            key={genre.slug}
            className={`genre-tile ${genre.slug}`}
            to={`/library?genres=${genre.slug}`}
          >
            <span aria-hidden="true" />
            {genre.name}
          </Link>
        ))}
      </div>
      <div id="more-genres" hidden={!expanded}>
        {expanded && all.isPending && <Loading label="Loading genres…" />}
        {all.isError && <Problem error={all.error} retry={all.refetch} />}
        <div className="other-genres">
          {others?.map((genre) => (
            <Link
              key={genre.id}
              className="chip"
              to={`/library?genres=${encodeURIComponent(genre.slug)}`}
            >
              {genre.name}
            </Link>
          ))}
          {others?.length === 0 && <p className="muted">All available genres are shown above.</p>}
        </div>
      </div>
    </section>
  );
}

export function BookRow({
  id,
  heading,
  books,
  signedIn,
  action,
  children,
}: {
  id: string;
  heading: string;
  books?: Book[];
  signedIn: boolean;
  action: { label: string; to: string };
  /** Shown above the books: loading, an error or an empty message. */
  children?: ReactNode;
}) {
  const section = useReveal<HTMLElement>();
  return (
    <section ref={section} className="library-section" aria-labelledby={id}>
      <div className="section-heading">
        <h2 id={id}>{heading}</h2>
        <Link className="section-action" to={action.to}>
          {action.label} <ArrowRight size={17} aria-hidden />
        </Link>
      </div>
      {children}
      {!!books?.length && (
        <ul className="book-list grid">
          {books.map((book) => (
            <BookCard key={book.id} book={book} signedIn={signedIn} eager={false} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The newest books, leaving out ones already shown elsewhere on the page. */
export function RecentBooks({
  viewerId,
  enabled,
  exclude,
}: {
  viewerId?: string;
  enabled: boolean;
  exclude: string[];
}) {
  const books = useInfiniteQuery({ ...bookList('', viewerId), enabled });
  const recent = books.data?.pages[0]?.items;
  const latest = recent?.filter((book) => !exclude.includes(book.id)).slice(0, 6);
  if (recent?.length && !latest?.length) return null;
  return (
    <BookRow
      id="recent-heading"
      heading="Recently added"
      books={latest}
      signedIn={!!viewerId}
      action={{ label: 'View all books', to: '/library' }}
    >
      {books.isPending && <Loading label="Loading books…" />}
      {books.isError && <Problem error={books.error} retry={books.refetch} />}
      {recent?.length === 0 && <p className="muted">The library is waiting for its first book.</p>}
    </BookRow>
  );
}

export function HomeEnd({ moderator }: { moderator: boolean }) {
  const contribute = useReveal<HTMLElement>();
  return (
    <>
      <section ref={contribute} className="contribute" aria-labelledby="contribute-heading">
        <div>
          <h2 id="contribute-heading">Missing a book you love?</h2>
          <p>
            {moderator
              ? 'Add it to the library for everyone to discover.'
              : 'Suggest it for the library. A volunteer or admin will review it.'}
          </p>
          <Link className="button primary" to="/books/new">
            {moderator ? 'Add a title' : 'Suggest a title'} <ArrowRight aria-hidden />
          </Link>
        </div>
        <img src="/reading-hills.webp" alt="" width="1999" height="787" loading="lazy" />
      </section>
      <footer className="home-footer">
        <Link className="brand" to="/">
          <img src="/shelf.svg" alt="" width="32" height="28" /> Shelf
        </Link>
        <a className="section-action" href="#root">
          Back to top <ArrowUp size={16} aria-hidden />
        </a>
      </footer>
    </>
  );
}
