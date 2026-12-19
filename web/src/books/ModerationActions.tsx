import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { LIMITS, rejectBookSchema, type Book, type RejectBookInput } from '@book-library/shared';
import { api, errorText } from '../api';
import { Dialog } from '../components/Dialog';
import { Field, fieldProps } from '../components/Field';

export function ModerationActions({ book }: { book: Book }) {
  const client = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const decision = useMutation({
    mutationFn: (rejection: RejectBookInput | null) =>
      rejection ? api.reject(book.id, rejection) : api.approve(book.id),
    onSuccess: async () => {
      // Publishing or withdrawing changes the public catalog, queue and filter counts.
      await Promise.all(
        ['books', 'genres', 'authors'].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
      setRejecting(false);
    },
  });
  if (!book.permissions.canReview) return null;
  function cancel() {
    decision.reset();
    setRejecting(false);
  }

  return (
    <div className="moderation-actions">
      {book.status !== 'APPROVED' && (
        <button
          type="button"
          className="button primary compact"
          disabled={decision.isPending}
          onClick={() => decision.mutate(null)}
        >
          <Check aria-hidden /> Approve
        </button>
      )}
      {book.status !== 'REJECTED' && (
        <button
          type="button"
          className="button outline compact destructive"
          disabled={decision.isPending}
          onClick={() => {
            decision.reset();
            setRejecting(true);
          }}
        >
          <X aria-hidden /> Reject
        </button>
      )}
      {!rejecting && decision.isError && (
        <p className="field-error" role="alert">
          {errorText(decision.error)}
        </p>
      )}
      {rejecting && (
        <RejectDialog
          title={book.title}
          cancel={cancel}
          busy={decision.isPending}
          error={decision.error}
          submit={decision.mutate}
        />
      )}
    </div>
  );
}

function RejectDialog({
  title,
  cancel,
  busy,
  error,
  submit,
}: {
  title: string;
  cancel: () => void;
  busy: boolean;
  error: Error | null;
  submit: (input: RejectBookInput) => void;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<RejectBookInput>({
    resolver: zodResolver(rejectBookSchema),
  });
  return (
    <Dialog title="Reject this book?" close={cancel} busy={busy}>
      <form className="review-form" onSubmit={handleSubmit(submit)}>
        <p>
          <strong>{title}</strong> will be hidden from the public library. The reader can correct
          the details and resubmit it.
        </p>
        <Field
          id="reason"
          label="Feedback for the reader"
          hint="Optional"
          error={errors.reason?.message}
        >
          <textarea
            {...fieldProps('reason', errors.reason?.message)}
            {...register('reason')}
            rows={4}
            maxLength={LIMITS.rejectionReason.max}
            placeholder="What should the reader correct?"
          />
        </Field>
        {error && (
          <p className="field-error" role="alert">
            {errorText(error)}
          </p>
        )}
        <div className="actions dialog-actions">
          <button type="button" className="text-link" onClick={cancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="button danger" disabled={busy}>
            {busy ? 'Rejecting…' : 'Reject book'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
