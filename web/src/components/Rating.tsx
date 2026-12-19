import { Star } from 'lucide-react';
import type { Book } from '@book-library/shared';

export function Rating({ book }: { book: Book }) {
  const { averageRating, reviewCount } = book;
  return (
    <span className="rating-summary">
      <Star size={15} aria-hidden fill={averageRating == null ? 'none' : 'currentColor'} />
      {averageRating == null ? (
        'No reviews yet'
      ) : (
        <>
          <strong>{averageRating.toFixed(1)}</strong>
          <span>
            ({reviewCount} {reviewCount === 1 ? 'review' : 'reviews'})
          </span>
        </>
      )}
    </span>
  );
}
