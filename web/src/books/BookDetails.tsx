import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useParams } from 'react-router';
import { bookDetails, RequestError, session } from '../api';
import { BackLink, Loading, Missing, Problem } from '../components/Feedback';
import { Cover } from '../components/Cover';

export function BookDetails() {
  const { id = '' } = useParams();
  const { state } = useLocation();
  const { data: user, isPending: checkingSession } = useQuery(session);
  const {
    data: book,
    isPending,
    error,
    refetch,
  } = useQuery({
    ...bookDetails(id, user?.id),
    enabled: !checkingSession,
  });
  const libraryUrl = state?.libraryUrl || '/';
  if (isPending) return <Loading label="Loading book…" />;
  if (error)
    return error instanceof RequestError && error.status === 404 ? (
      <Missing message="This book is no longer available." />
    ) : (
      <Problem error={error} retry={refetch} />
    );

  return (
    <article className="wrap subpage">
      <title>{`${book.title} · Shelf`}</title>
      <BackLink to={libraryUrl} />
      <div className="detail">
        <div className="detail-cover">
          <Cover book={book} eager />
        </div>
        <div className="detail-content">
          <div className="tags">
            {book.genres.map((g) => (
              <Link key={g.id} className="chip" to={`/?genres=${encodeURIComponent(g.slug)}`}>
                {g.name}
              </Link>
            ))}
          </div>
          <h1>{book.title}</h1>
          <p className="byline">
            by{' '}
            {book.authors.map((author, i) => (
              <span key={author.id}>
                {i > 0 ? ', ' : ''}
                <Link
                  to={`/?${new URLSearchParams({ authorId: author.id, authorName: author.name })}`}
                >
                  {author.name}
                </Link>
              </span>
            ))}
          </p>
          {book.publishedYear && <p className="muted">First published in {book.publishedYear}</p>}
          {book.description && (
            <div className="description">
              <h2>About this book</h2>
              <p>{book.description}</p>
            </div>
          )}
          <p className="credit">Added by {book.createdBy.name}</p>
        </div>
      </div>
    </article>
  );
}
