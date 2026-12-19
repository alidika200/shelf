import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bookmark, ChevronDown, LoaderCircle } from 'lucide-react';
import { SHELF_STATUSES, type Book, type ShelfStatus } from '@book-library/shared';
import { api } from '../api';

export const shelfLabels = {
  WANT_TO_READ: 'Want to read',
  READING: 'Reading',
  READ: 'Read',
} satisfies Record<ShelfStatus, string>;

export function ShelfControl({ book }: { book: Book }) {
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: (shelf: ShelfStatus | null) => api.setShelf(book.id, shelf),
    // Moving a title changes both lists and counts, including any open detail or match.
    onSuccess: () => client.invalidateQueries({ queryKey: ['books'] }),
  });
  const shelf = change.isPending ? change.variables : book.myShelf;

  return (
    <div className="shelf-control">
      <div className="shelf-picker" data-saved={!!shelf} aria-busy={change.isPending}>
        {change.isPending ? (
          <LoaderCircle className="spin" size={16} aria-hidden />
        ) : (
          <Bookmark size={16} fill={shelf ? 'currentColor' : 'none'} aria-hidden />
        )}
        <select
          aria-label={`Reading shelf for ${book.title}`}
          value={shelf ?? ''}
          disabled={change.isPending}
          onChange={(event) => {
            const value = event.target.value;
            change.mutate(SHELF_STATUSES.find((status) => status === value) ?? null);
          }}
        >
          {!shelf && (
            <option value="" disabled>
              Add to shelf
            </option>
          )}
          {SHELF_STATUSES.map((status) => (
            <option key={status} value={status}>
              {shelfLabels[status]}
            </option>
          ))}
          {shelf && <option value="">Remove from shelf</option>}
        </select>
        <ChevronDown size={15} aria-hidden />
      </div>
      {change.isError && (
        <p role="alert" className="field-error">
          Couldn’t update your shelf. Try again.
        </p>
      )}
    </div>
  );
}
