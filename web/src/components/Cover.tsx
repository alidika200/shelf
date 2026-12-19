import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import type { Book } from '@book-library/shared';

type CoverBook = Pick<Book, 'title' | 'coverUrl'> & { authors: { name: string }[] };

export function Cover({ book, eager = false }: { book: CoverBook; eager?: boolean }) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const url = book.coverUrl;
  const ready = !!url && loadedUrl === url;
  const color = [...book.title].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 6;
  return (
    <div className={`cover cover-${color}`} aria-hidden="true">
      {url && (
        <img
          key={url}
          src={url}
          className={ready ? 'ready' : undefined}
          loading={eager ? 'eager' : 'lazy'}
          referrerPolicy="no-referrer"
          alt=""
          onLoad={() => setLoadedUrl(url)}
          onError={() => setLoadedUrl(null)}
        />
      )}
      {!ready && (
        <div className="cover-lettering">
          <BookOpen size={24} strokeWidth={1.4} />
          <span>{book.title || 'Book title'}</span>
          <small>{book.authors.map((a) => a.name).join(', ')}</small>
        </div>
      )}
    </div>
  );
}
