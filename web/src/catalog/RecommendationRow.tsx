import type { Book, RecommendationReason } from '@book-library/shared';
import { Link } from 'react-router';
import { SlidersHorizontal } from 'lucide-react';
import { useReveal } from '../motion/useReveal';
import { BookCard } from './BookCard';

function describe(reason?: RecommendationReason) {
  if (!reason?.name) return;
  if (reason.type === 'author') return `More by ${reason.name}`;
  if (reason.type === 'genre') return `Because you like ${reason.name}`;
}

export function RecommendationRow({
  heading,
  books,
  signedIn,
  returnTo,
  reasons,
  booksNeeded = 0,
  chooseGenres,
}: {
  heading: string;
  books: Book[];
  signedIn: boolean;
  returnTo: string;
  reasons?: Record<string, RecommendationReason>;
  booksNeeded?: number;
  chooseGenres?: () => void;
}) {
  const section = useReveal<HTMLElement>();
  return (
    <section ref={section} className="library-section" aria-labelledby="recommendations-heading">
      <div className="section-heading">
        <h2 id="recommendations-heading" tabIndex={-1}>
          {heading}
        </h2>
        {chooseGenres && !booksNeeded && (
          <button type="button" className="section-action" onClick={chooseGenres}>
            <SlidersHorizontal size={17} aria-hidden /> Choose your genres
          </button>
        )}
      </div>
      {booksNeeded > 0 ? (
        <div className="recommendation-start">
          <p>
            Favourite or read {booksNeeded} more {booksNeeded === 1 ? 'book' : 'books'} and your
            recommendations will appear here.
          </p>
          <div className="actions">
            <button type="button" className="button primary" onClick={chooseGenres}>
              Choose your genres
            </button>
            <Link className="text-link" to="/library">
              Browse the library
            </Link>
          </div>
        </div>
      ) : (
        <ul className="book-list grid">
          {books.map((book) => (
            <BookCard
              key={book.id}
              book={book}
              signedIn={signedIn}
              eager={false}
              returnTo={returnTo}
              reason={describe(reasons?.[book.id])}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
