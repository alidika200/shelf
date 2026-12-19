import { useEffect, useRef, useState, type RefObject } from 'react';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import type { Book, Page } from '@book-library/shared';
import { Problem } from '../components/Feedback';
import { useNearEnd } from './useNearEnd';

// Pages loaded by scrolling before the reader has to ask for more. The cap bounds the size of
// the page and gives keyboard and screen reader users a place where the list stops growing.
export const AUTO_PAGES = 5;

export function CatalogPager({
  books,
  list,
  resetKey,
}: {
  books: UseInfiniteQueryResult<InfiniteData<Page<Book>, string | null>>;
  list: RefObject<HTMLElement | null>;
  resetKey: string;
}) {
  const pages = books.data?.pages ?? [];
  const shown = pages.reduce((sum, page) => sum + page.items.length, 0);
  const total = pages.at(-1)?.total ?? 0;
  const more = shown > 0 && books.hasNextPage;

  // Each press of the button allows another run of automatic pages for the same search.
  const [allowance, setAllowance] = useState({ key: resetKey, from: 0 });
  const from = allowance.key === resetKey ? allowance.from : 0;
  const container = useRef<HTMLDivElement>(null);
  const focusFrom = useRef<number | null>(null);

  function load() {
    // A request already in flight is reused, so two calls can never overlap.
    if (!books.isFetching) void books.fetchNextPage({ cancelRefetch: false });
  }
  function loadByHand() {
    if (books.isFetching) return;
    setAllowance({ key: resetKey, from: pages.length });
    focusFrom.current = shown;
    load();
  }

  const marker = useNearEnd(
    more && !books.isFetching && !books.isError && pages.length < from + AUTO_PAGES,
    load,
  );

  // After a press of the button, continue from the first new book. The button moves below the
  // new books or disappears. Books added by scrolling never move focus.
  useEffect(() => {
    const index = focusFrom.current;
    if (index === null || books.isFetching) return;
    focusFrom.current = null;
    const active = document.activeElement;
    if (shown > index && (active === document.body || container.current?.contains(active)))
      list.current?.children[index]?.querySelector('a')?.focus();
  }, [books.isFetching, shown, list]);

  const status = !shown
    ? ''
    : books.isPlaceholderData
      ? 'Updating books…'
      : books.isFetchingNextPage
        ? 'Loading more books…'
        : more
          ? `Showing ${shown} of ${total} books`
          : `End of results · ${shown === 1 ? '1 book' : `all ${shown} books`} shown`;

  return (
    <div className="catalog-pager" ref={container}>
      {more && <div ref={marker} className="scroll-marker" aria-hidden />}
      {books.isError && (
        <Problem
          error={books.error}
          retry={books.isFetchNextPageError ? loadByHand : books.refetch}
        />
      )}
      <p className="catalog-status" role="status">
        {status}
      </p>
      {more && !books.isError && (
        <div className="load-more">
          <button
            type="button"
            aria-disabled={books.isFetching}
            className="button outline"
            onClick={loadByHand}
          >
            {books.isFetchingNextPage ? 'Loading…' : 'Load more'}
            <ChevronDown />
          </button>
        </div>
      )}
    </div>
  );
}
