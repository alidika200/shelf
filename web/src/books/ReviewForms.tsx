import { useId } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Star } from 'lucide-react';
import {
  LIMITS,
  reviewInputSchema,
  replyInputSchema,
  type Book,
  type Review,
  type ReviewInput,
  type ReplyInput,
} from '@book-library/shared';
import { api } from '../api';
import { Dialog } from '../components/Dialog';
import { Field, fieldProps, showFormError } from '../components/Field';

type FormActions = {
  close: () => void;
  refresh: () => Promise<void>;
};

export function ReviewForm({ book, close, refresh }: FormActions & { book: Book }) {
  const existing = book.myReview;
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ReviewInput>({
    resolver: zodResolver(reviewInputSchema),
    defaultValues: { rating: existing?.rating, body: existing?.body ?? '' },
  });

  async function submit(input: ReviewInput) {
    try {
      await api.saveReview(book.id, input);
      await refresh();
      close();
    } catch (error) {
      showFormError(error, setError);
    }
  }

  return (
    <Dialog
      title={existing ? 'Edit your review' : 'Write a review'}
      close={close}
      busy={isSubmitting}
    >
      <form className="review-form" noValidate onSubmit={handleSubmit(submit)}>
        <fieldset aria-describedby={errors.rating ? 'rating-error' : undefined}>
          <legend>Your rating</legend>
          <Controller
            control={control}
            name="rating"
            render={({ field }) => (
              <div className="star-picker">
                {[1, 2, 3, 4, 5].map((value) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={field.name}
                      value={value}
                      aria-label={value === 1 ? '1 star' : `${value} stars`}
                      checked={field.value === value}
                      onChange={() => field.onChange(value)}
                      onBlur={field.onBlur}
                      ref={value === 1 ? field.ref : undefined}
                    />
                    <Star
                      aria-hidden
                      size={30}
                      fill={field.value >= value ? 'currentColor' : 'none'}
                    />
                  </label>
                ))}
              </div>
            )}
          />
          {errors.rating && (
            <p className="field-error" id="rating-error" role="alert">
              {errors.rating.message}
            </p>
          )}
        </fieldset>
        <Field
          id="review-body"
          label="Your review"
          hint={`Optional, up to ${LIMITS.reviewBody.max} characters`}
          error={errors.body?.message}
        >
          <textarea
            {...fieldProps('review-body', errors.body?.message)}
            {...register('body')}
            rows={5}
            maxLength={LIMITS.reviewBody.max}
            placeholder="What stayed with you after reading?"
          />
        </Field>
        {errors.root && (
          <p className="field-error" role="alert">
            {errors.root.message}
          </p>
        )}
        <div className="actions dialog-actions">
          <button type="button" className="text-link" disabled={isSubmitting} onClick={close}>
            Cancel
          </button>
          <button className="button primary" disabled={isSubmitting}>
            {isSubmitting ? 'Saving…' : existing ? 'Save review' : 'Post review'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function ReplyForm({
  bookId,
  review,
  close,
  refresh,
}: FormActions & { bookId: string; review: Review }) {
  const id = useId();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ReplyInput>({ resolver: zodResolver(replyInputSchema) });

  async function submit(input: ReplyInput) {
    try {
      await api.addReply(bookId, review.id, input);
      await refresh();
      close();
    } catch (error) {
      showFormError(error, setError);
    }
  }

  return (
    <form className="reply-form" noValidate onSubmit={handleSubmit(submit)}>
      <Field
        id={id}
        label={`Reply to ${review.author.name}`}
        hint={`Up to ${LIMITS.replyBody.max} characters`}
        error={errors.body?.message}
      >
        <textarea
          {...fieldProps(id, errors.body?.message)}
          {...register('body')}
          autoFocus
          maxLength={LIMITS.replyBody.max}
          rows={3}
        />
      </Field>
      {errors.root && (
        <p className="field-error" role="alert">
          {errors.root.message}
        </p>
      )}
      <div className="reply-actions">
        <button type="button" className="text-link" disabled={isSubmitting} onClick={close}>
          Cancel
        </button>
        <button className="button primary compact" disabled={isSubmitting}>
          {isSubmitting ? 'Posting…' : 'Post reply'}
        </button>
      </div>
    </form>
  );
}
