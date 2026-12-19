import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import type { Book } from '@book-library/shared';
import { bookDetails, bookList, session } from '../api';
import { Cover } from '../components/Cover';
import { BackLink, Loading, Missing, Problem } from '../components/Feedback';
import { StatusBadge } from '../components/StatusBadge';
import { ModerationActions } from './ModerationActions';

const statuses = [
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
];

export default function Suggestions({ mine = false }: { mine?: boolean }) {
  const client = useQueryClient();
  const viewer = useQuery(session);
  const { pathname, search } = useLocation();
  const [params] = useSearchParams();
  const tabs = statuses.filter(({ key }) => mine || key !== 'approved');
  const status = tabs.find(({ key }) => key === params.get('status'))?.key ?? 'pending';
  const query = `${mine ? 'mine=true&' : ''}status=${status}`;
  const title = mine ? 'My suggestions' : 'Review queue';
  const libraryUrl = pathname + search;
  const user = viewer.data;
  const queue = useInfiniteQuery({
    ...bookList(query, user?.id),
    enabled: !!user && (mine || user.role !== 'USER'),
    staleTime: 0,
  });
  if (viewer.isPending) return <Loading />;
  if (viewer.isError) return <Problem error={viewer.error} retry={viewer.refetch} />;
  if (!user) return <Navigate to="/login" state={{ returnTo: pathname + search }} replace />;
  if (!mine && user.role === 'USER')
    return <Missing message="Only volunteers and administrators can review suggestions." />;
  const total = queue.data?.pages[0]?.total;
  const items = queue.data?.pages.flatMap((page) => page.items);
  // A reviewer can decide while the reader still has the pending book cached.
  // The list includes the full book, including the latest permissions and feedback.
  function remember(book: Book) {
    client.setQueryData(bookDetails(book.id, user?.id).queryKey, book);
  }
  return (
    <section className="wrap subpage review-queue">
      <title>{`${title} · Shelf`}</title>
      <BackLink />
      <h1>{title}</h1>
      {mine && (
        <p className="muted suggestions-intro">
          Follow the books you’ve suggested to the library and check for feedback.
        </p>
      )}
      <nav className="queue-nav" aria-label="Suggestion status">
        {tabs.map(({ key, label }) => (
          <Link
            key={key}
            to={key === 'pending' ? pathname : `${pathname}?status=${key}`}
            aria-current={status === key ? 'page' : undefined}
            preventScrollReset
          >
            {label} {status === key && total !== undefined && <span>({total})</span>}
          </Link>
        ))}
      </nav>
      {queue.isPending && <Loading label="Loading suggestions…" />}
      {items?.length === 0 && (
        <div className="empty">
          <p>
            {status === 'pending'
              ? 'No suggestions are waiting for review.'
              : `No ${status} suggestions.`}
          </p>
          {mine && user.role === 'USER' && (
            <Link className="button outline" to="/books/new">
              Suggest a book
            </Link>
          )}
        </div>
      )}
      {!!items?.length && (
        <ul className="queue-list">
          {items.map((book) => (
            <li key={book.id}>
              <Link
                className="queue-book"
                to={`/books/${book.id}`}
                onClick={() => remember(book)}
                state={{ libraryUrl }}
              >
                <Cover book={book} />
                <div>
                  <StatusBadge status={book.status} />
                  <h2>{book.title}</h2>
                  <p>
                    {book.authors.map((author) => author.name).join(', ')}
                    {book.publishedYear && ` · ${book.publishedYear}`}
                  </p>
                  {!mine && <p className="muted">Suggested by {book.createdBy.name}</p>}
                  {book.rejectionReason && (
                    <p className="suggestion-feedback">
                      <strong>Feedback</strong> {book.rejectionReason}
                    </p>
                  )}
                </div>
              </Link>
              {mine ? (
                book.status === 'REJECTED' &&
                book.permissions.canEdit &&
                !book.permissions.canReview && (
                  <Link
                    className="button primary compact"
                    to={`/books/${book.id}/edit`}
                    state={{ libraryUrl }}
                    onClick={() => remember(book)}
                  >
                    Edit and resubmit
                  </Link>
                )
              ) : (
                <ModerationActions book={book} />
              )}
            </li>
          ))}
        </ul>
      )}
      {queue.isError && (
        <Problem
          error={queue.error}
          retry={queue.isFetchNextPageError ? queue.fetchNextPage : queue.refetch}
        />
      )}
      {queue.hasNextPage && !queue.isError && (
        <button
          type="button"
          className="button outline"
          onClick={() => queue.fetchNextPage()}
          disabled={queue.isFetching}
        >
          Load more suggestions
        </button>
      )}
    </section>
  );
}
