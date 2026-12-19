import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { MessageCircle, Pencil, Star, Trash2 } from 'lucide-react';
import type { Book, Review, User } from '@book-library/shared';
import { api, errorText } from '../api';
import { Dialog } from '../components/Dialog';
import { Loading, Problem } from '../components/Feedback';
import { ReplyForm, ReviewForm } from './ReviewForms';

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });

function Byline({ author, createdAt }: Pick<Review, 'author' | 'createdAt'>) {
  return (
    <div className="review-byline">
      <strong>{author.name}</strong>
      <time dateTime={createdAt}>{dateFormat.format(new Date(createdAt))}</time>
    </div>
  );
}

function DeleteAction({ kind, remove }: { kind: 'review' | 'reply'; remove: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const deletion = useMutation({ mutationFn: remove, onSuccess: () => setOpen(false) });
  return (
    <>
      <button
        type="button"
        className="review-delete"
        onClick={() => {
          deletion.reset();
          setOpen(true);
        }}
      >
        <Trash2 size={15} aria-hidden /> Delete {kind}
      </button>
      {open && (
        <Dialog title={`Delete ${kind}?`} busy={deletion.isPending} close={() => setOpen(false)}>
          <p>
            {kind === 'review'
              ? 'This will permanently delete this review and all its replies.'
              : 'This will permanently delete this reply.'}
          </p>
          {deletion.isError && (
            <p className="field-error" role="alert">
              {errorText(deletion.error)}
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="button outline"
              disabled={deletion.isPending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button danger"
              disabled={deletion.isPending}
              onClick={() => deletion.mutate()}
            >
              {deletion.isPending ? 'Deleting…' : `Delete ${kind}`}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function ReviewThread({
  bookId,
  review,
  signedIn,
  refreshReplies,
  refreshReviews,
}: {
  bookId: string;
  review: Review;
  signedIn: boolean;
  refreshReplies: () => Promise<void>;
  refreshReviews: () => Promise<void>;
}) {
  const [replying, setReplying] = useState(false);
  return (
    <article className="review-thread" aria-label={`Review by ${review.author.name}`}>
      <Byline {...review} />
      <div className="review-stars" role="img" aria-label={`${review.rating} out of 5 stars`}>
        {[1, 2, 3, 4, 5].map((star) => (
          <Star
            key={star}
            size={17}
            aria-hidden
            fill={star <= review.rating ? 'currentColor' : 'none'}
          />
        ))}
      </div>
      {review.body && <p>{review.body}</p>}
      {review.permissions.canDelete && (
        <DeleteAction
          kind="review"
          remove={async () => {
            await api.removeReview(bookId, review.id);
            await refreshReviews();
          }}
        />
      )}
      {review.replies.map((reply) => (
        <div className="review-reply" key={reply.id}>
          <Byline {...reply} />
          <p>{reply.body}</p>
          {reply.permissions.canDelete && (
            <DeleteAction
              kind="reply"
              remove={async () => {
                await api.removeReply(bookId, review.id, reply.id);
                await refreshReplies();
              }}
            />
          )}
        </div>
      ))}
      {signedIn &&
        (replying ? (
          <ReplyForm
            bookId={bookId}
            review={review}
            close={() => setReplying(false)}
            refresh={refreshReplies}
          />
        ) : (
          <button type="button" className="reply-button" onClick={() => setReplying(true)}>
            <MessageCircle size={16} aria-hidden /> Reply
          </button>
        ))}
    </article>
  );
}

export function Reviews({ book, viewer }: { book: Book; viewer?: User | null }) {
  const [editing, setEditing] = useState(false);
  const client = useQueryClient();
  const queryKey = ['books', 'reviews', viewer?.id, book.id];
  const reviews = useInfiniteQuery({
    queryKey,
    enabled: book.reviewCount > 0,
    queryFn: ({ pageParam, signal }) => api.reviews(book.id, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  // Ratings affect the detail page, catalog order and review list. Replies only affect the thread.
  const refreshReviews = () => client.invalidateQueries({ queryKey: ['books'] });
  const refreshReplies = () => client.invalidateQueries({ queryKey });

  return (
    <section className="reviews" id="reviews" aria-labelledby="reviews-heading">
      <div className="reviews-heading">
        <h2 id="reviews-heading">
          Reader reviews <span>({book.reviewCount})</span>
        </h2>
        {viewer ? (
          <button type="button" className="button outline compact" onClick={() => setEditing(true)}>
            <Pencil aria-hidden /> {book.myReview ? 'Edit your review' : 'Write a review'}
          </button>
        ) : (
          <Link className="text-link" to="/login" state={{ returnTo: `/books/${book.id}#reviews` }}>
            Sign in to review
          </Link>
        )}
      </div>
      {editing && viewer && (
        <ReviewForm book={book} close={() => setEditing(false)} refresh={refreshReviews} />
      )}
      {book.reviewCount === 0 ? (
        <p className="muted">Be the first to rate this book.</p>
      ) : (
        <>
          {reviews.isPending && <Loading label="Loading reviews…" />}
          {reviews.data?.pages
            .flatMap((page) => page.items)
            .map((review) => (
              <ReviewThread
                key={review.id}
                bookId={book.id}
                review={review}
                signedIn={!!viewer}
                refreshReplies={refreshReplies}
                refreshReviews={refreshReviews}
              />
            ))}
          {reviews.isError && (
            <Problem
              error={reviews.error}
              retry={reviews.isFetchNextPageError ? reviews.fetchNextPage : reviews.refetch}
            />
          )}
          {reviews.hasNextPage && !reviews.isError && (
            <button
              type="button"
              className="button outline"
              disabled={reviews.isFetching}
              onClick={() => reviews.fetchNextPage()}
            >
              {reviews.isFetchingNextPage ? 'Loading…' : 'Load more reviews'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
