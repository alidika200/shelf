import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { api, session } from '../api';
import { Cover } from '../components/Cover';
import { BackLink, Loading, Missing, Problem } from '../components/Feedback';
import { StatusBadge } from '../components/StatusBadge';
import { ModerationActions } from './ModerationActions';

export default function ReviewQueue() {
  const viewer = useQuery(session);
  const { pathname, search } = useLocation();
  const [params] = useSearchParams();
  const rejected = params.get('status') === 'rejected';
  const query = rejected ? 'status=rejected' : 'status=pending';
  const user = viewer.data;
  const queue = useInfiniteQuery({
    queryKey: ['books', 'catalog', user?.id, query],
    queryFn: ({ pageParam, signal }) => api.books(query, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: !!user && user.role !== 'USER',
    staleTime: 0,
  });
  if (viewer.isPending) return <Loading />;
  if (viewer.isError) return <Problem error={viewer.error} retry={viewer.refetch} />;
  if (!user) return <Navigate to="/login" state={{ returnTo: pathname + search }} replace />;
  if (user.role === 'USER')
    return <Missing message="Only volunteers and administrators can review suggestions." />;
  const total = queue.data?.pages[0]?.total;
  const items = queue.data?.pages.flatMap((page) => page.items);
  return (
    <section className="wrap subpage review-queue">
      <title>Review queue · Shelf</title>
      <BackLink />
      <h1>Review queue</h1>
      <nav className="queue-nav" aria-label="Suggestion status">
        <Link to="/review-queue" aria-current={!rejected ? 'page' : undefined}>
          Pending {!rejected && total !== undefined && <span>({total})</span>}
        </Link>
        <Link to="/review-queue?status=rejected" aria-current={rejected ? 'page' : undefined}>
          Rejected {rejected && total !== undefined && <span>({total})</span>}
        </Link>
      </nav>
      {queue.isPending && <Loading label="Loading suggestions…" />}
      {items?.length === 0 && (
        <p className="empty">
          {rejected ? 'No rejected suggestions.' : 'No suggestions are waiting for review.'}
        </p>
      )}
      {!!items?.length && (
        <ul className="queue-list">
          {items.map((book) => (
            <li key={book.id}>
              <Link
                className="queue-book"
                to={`/books/${book.id}`}
                state={{ libraryUrl: pathname + search }}
              >
                <Cover book={book} />
                <div>
                  <StatusBadge status={book.status} />
                  <h2>{book.title}</h2>
                  <p>
                    {book.authors.map((author) => author.name).join(', ')}
                    {book.publishedYear && ` · ${book.publishedYear}`}
                  </p>
                  <p className="muted">Suggested by {book.createdBy.name}</p>
                  {book.rejectionReason && <p>{book.rejectionReason}</p>}
                </div>
              </Link>
              <ModerationActions book={book} />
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
