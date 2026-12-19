import type { Book } from '@book-library/shared';
import { ExternalLink } from 'lucide-react';

/**
 * Searches elsewhere for a book by title and first author. They are searches,
 * not product pages: the library stores works, so there is no ISBN to link to
 * one edition.
 */
export function FindACopy({ book }: { book: Pick<Book, 'title' | 'authors'> }) {
  const words = [book.title, book.authors[0]?.name].filter(Boolean).join(' ');
  const places = [
    {
      name: 'Amazon',
      url: `https://www.amazon.com/s?${new URLSearchParams({ i: 'stripbooks', k: words })}`,
    },
    {
      name: 'WorldCat libraries',
      url: `https://search.worldcat.org/search?${new URLSearchParams({ q: words })}`,
    },
  ];
  return (
    <p className="find-copy">
      <span id="find-copy">Find a copy:</span>
      {places.map(({ name, url }) => (
        <a
          key={name}
          className="text-link"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-describedby="find-copy"
        >
          {name}
          <ExternalLink size={14} aria-hidden />
          <span className="visually-hidden"> (opens in a new tab)</span>
        </a>
      ))}
    </p>
  );
}
