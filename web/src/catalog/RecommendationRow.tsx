import type { Book } from '@book-library/shared';
import { useReveal } from '../motion/useReveal';
import { BookCard } from './BookCard';

export function RecommendationRow({
  heading,
  books,
  signedIn,
  returnTo,
}: {
  heading: string;
  books: Book[];
  signedIn: boolean;
  returnTo: string;
}) {
  const section = useReveal<HTMLElement>();
  return (
    <section ref={section} className="library-section" aria-labelledby="recommendations-heading">
      <div className="section-heading">
        <h2 id="recommendations-heading">{heading}</h2>
      </div>
      <ul className="book-list grid">
        {books.map((book) => (
          <BookCard
            key={book.id}
            book={book}
            signedIn={signedIn}
            eager={false}
            returnTo={returnTo}
          />
        ))}
      </ul>
    </section>
  );
}
