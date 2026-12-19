import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Pencil, Trash2 } from 'lucide-react';
import type { Book } from '@book-library/shared';
import { api, bookDetails, errorText, RequestError, session } from '../api';
import { BackLink, Loading, Missing, Problem } from '../components/Feedback';
import { Cover } from '../components/Cover';
import { Dialog } from '../components/Dialog';
import { FavouriteButton } from '../components/FavouriteButton';
import { Rating } from '../components/Rating';
import { Reviews } from './Reviews';

function DeleteBook({
  book,
  close,
  returnTo,
}: {
  book: Book;
  close: () => void;
  returnTo: string;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.remove(book.id),
    onSuccess: () => {
      navigate(returnTo, { replace: true });
      client.removeQueries({ queryKey: ['books', 'detail'] });
      void client.invalidateQueries({ queryKey: ['books', 'catalog'] });
      void client.invalidateQueries({ queryKey: ['genres'] });
    },
  });
  return (
    <Dialog title="Delete book?" close={close} busy={remove.isPending}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          remove.mutate();
        }}
      >
        <p className="delete-copy">
          This will permanently remove <strong>{book.title}</strong> from the library for everyone.
        </p>
        {remove.isError && (
          <p className="field-error" role="alert">
            {errorText(remove.error)}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="button outline"
            onClick={close}
            disabled={remove.isPending}
          >
            Cancel
          </button>
          <button className="button danger" type="submit" disabled={remove.isPending}>
            {remove.isPending ? 'Deleting…' : 'Delete book'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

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
  const [confirm, setConfirm] = useState(false);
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
          <a href="#reviews" className="rating-link">
            <Rating book={book} />
          </a>
          {book.description && (
            <div className="description">
              <h2>About this book</h2>
              <p>{book.description}</p>
            </div>
          )}
          <p className="credit">Added by {book.createdBy.name}</p>
          {user && (
            <div className="actions">
              <FavouriteButton book={book} />
              {book.permissions.canEdit && (
                <Link className="button primary" to={`/books/${id}/edit`} state={{ libraryUrl }}>
                  <Pencil />
                  Edit book
                </Link>
              )}
              {book.permissions.canDelete && (
                <button
                  type="button"
                  className="button outline destructive"
                  onClick={() => setConfirm(true)}
                >
                  <Trash2 />
                  Delete
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <Reviews key={book.id} book={book} viewer={user} />
      {confirm && <DeleteBook book={book} close={() => setConfirm(false)} returnTo={libraryUrl} />}
    </article>
  );
}
