import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ExternalLink } from 'lucide-react';
import { LIMITS } from '@book-library/shared';
import { api } from '../api';
import { useDebouncedValue } from '../useDebouncedValue';
import { Cover } from '../components/Cover';
import { ShelfControl } from '../components/ShelfControl';
import { StatusBadge } from '../components/StatusBadge';

export function SimilarBooks({ title, viewerId }: { title: string; viewerId: string }) {
  const trimmed = title.trim();
  const term = useDebouncedValue(trimmed, 400);
  const ready = term === trimmed && term.length >= 2 && term.length <= LIMITS.title.max;
  const matches = useQuery({
    queryKey: ['books', 'similar', viewerId, term],
    queryFn: ({ signal }) => api.similar(term, signal),
    enabled: ready,
    retry: false,
  });

  // Suggestions are optional. Hide stale matches while the reader keeps typing.
  if (!ready || matches.isError || !matches.data?.items.length) return null;
  return (
    <section className="similar-books" aria-labelledby="matches-heading">
      <h2 id="matches-heading">Is it one of these?</h2>
      <p className="muted">Add a match to your shelf, or keep going if this is a different book.</p>
      <ul>
        {matches.data.items.map((book) => (
          <li key={book.id}>
            <Link to={`/books/${book.id}`} target="_blank" rel="noopener">
              <Cover book={book} />
              <div>
                <strong>
                  {book.title} <ExternalLink size={13} aria-hidden />
                </strong>
                <p>
                  {book.authors.map((author) => author.name).join(', ')}
                  {book.publishedYear && ` · ${book.publishedYear}`}
                </p>
                <span className="visually-hidden">Opens in a new tab</span>
              </div>
            </Link>
            {book.status === 'APPROVED' ? (
              <ShelfControl book={book} />
            ) : (
              <StatusBadge status={book.status} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
