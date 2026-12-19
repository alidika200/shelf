import type { BookStatus } from '@book-library/shared';

export function StatusBadge({ status }: { status: BookStatus }) {
  if (status === 'APPROVED') return null;
  return (
    <span className="book-status" data-status={status}>
      {status === 'PENDING' ? 'Pending review' : 'Rejected'}
    </span>
  );
}
