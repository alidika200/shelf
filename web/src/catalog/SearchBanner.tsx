import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { LIMITS } from '@book-library/shared';

export function SearchBanner({
  query,
  onSearch,
}: {
  query: string;
  onSearch: (term: string) => void;
}) {
  const [draft, setDraft] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(query), [query]);

  useEffect(() => {
    if (draft.trim() === query) return;
    const timer = setTimeout(() => onSearch(draft.trim()), 300);
    return () => clearTimeout(timer);
  }, [draft, query, onSearch]);

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key !== '/' ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        document.querySelector('dialog[open]')
      )
        return;
      if (
        e.target instanceof Element &&
        e.target.closest('input,textarea,select,[contenteditable]')
      )
        return;
      e.preventDefault();
      input.current?.focus();
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);

  return (
    <section className="hero" aria-label="Search the library">
      <div className="hero-copy">
        <h1>
          Find your next <em>read.</em>
        </h1>
        <form
          className="search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onSearch(draft.trim());
          }}
        >
          <Search size={22} aria-hidden />
          <input
            ref={input}
            type="search"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={LIMITS.searchQuery.max}
            aria-label="Search by title or author"
            placeholder="Search by title or author…"
          />
          {draft ? (
            <button
              type="button"
              aria-label="Clear search"
              className="icon-button"
              onClick={() => {
                setDraft('');
                onSearch('');
                input.current?.focus();
              }}
            >
              <X size={18} />
            </button>
          ) : (
            <kbd aria-hidden>/</kbd>
          )}
        </form>
      </div>
      <img
        className="hero-art"
        src="/reading-hills.webp"
        alt=""
        width="1999"
        height="787"
        fetchPriority="high"
      />
    </section>
  );
}
