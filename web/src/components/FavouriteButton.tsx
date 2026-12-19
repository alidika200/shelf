import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Heart } from 'lucide-react';
import type { Book } from '@book-library/shared';
import { api, refreshAfterSaving } from '../api';

export function FavouriteButton({ book, compact = false }: { book: Book; compact?: boolean }) {
  const client = useQueryClient();
  const favourite = useMutation({
    mutationFn: () => api.setFavourite(book.id, !book.isFavourite),
    // Removing an item can change the total and every page of a filtered list.
    onSuccess: ({ isFavourite }) => refreshAfterSaving(client, book.id, { isFavourite }),
  });

  return (
    <div className={compact ? 'card-favourite' : 'detail-favourite'}>
      <button
        type="button"
        className={compact ? 'favourite-toggle' : 'button outline favourite-toggle'}
        aria-label={`Favourite ${book.title}`}
        aria-pressed={book.isFavourite}
        title={book.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
        disabled={favourite.isPending}
        onClick={() => favourite.mutate()}
      >
        <Heart size={18} aria-hidden />
        {!compact && (book.isFavourite ? 'Favourited' : 'Favourite')}
      </button>
      {favourite.isError && (
        <p className="field-error" role="alert">
          Couldn’t update favourites. Try again.
        </p>
      )}
    </div>
  );
}
