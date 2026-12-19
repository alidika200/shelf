import { Link, useLocation } from 'react-router';
import type { Book } from '@book-library/shared';
import { Cover } from '../components/Cover';
import { FavouriteButton } from '../components/FavouriteButton';
import { Rating } from '../components/Rating';
import { StatusBadge } from '../components/StatusBadge';
import { ShelfControl } from '../components/ShelfControl';

export function BookCard({
  book,
  eager,
  signedIn,
  returnTo,
  reason,
}: {
  book: Book;
  eager: boolean;
  signedIn: boolean;
  returnTo?: string;
  reason?: string;
}) {
  const { pathname, search } = useLocation();
  const libraryUrl = returnTo ?? (pathname === '/' ? '/' : pathname + search);
  return (
    <li>
      <Link className="book-card" to={`/books/${book.id}`} state={{ libraryUrl }}>
        <Cover book={book} eager={eager} />
        <div className="book-caption">
          <h3 title={book.title}>{book.title}</h3>
          <p>{book.authors.map((a) => a.name).join(', ')}</p>
          {reason && <p className="book-reason">{reason}</p>}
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
      {signedIn && book.status === 'APPROVED' && (
        <>
          <FavouriteButton book={book} compact />
          <ShelfControl book={book} />
        </>
      )}
    </li>
  );
}
