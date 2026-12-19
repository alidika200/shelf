import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Heart, Search, X } from 'lucide-react';
import { LIMITS, type Book } from '@book-library/shared';
import { api, genres, preferences, recommendations } from '../api';
import { useDebouncedValue } from '../useDebouncedValue';
import { Cover } from './Cover';
import { Dialog } from './Dialog';
import { Loading, Problem } from './Feedback';

type Props = { viewerId: string; close: () => void };

export default function WelcomeQuestions({ viewerId, close }: Props) {
  const [slugs, setSlugs] = useState<string[] | null>(null);
  return slugs === null ? (
    <GenreQuestion viewerId={viewerId} close={close} next={setSlugs} />
  ) : (
    <BookQuestion viewerId={viewerId} close={close} slugs={slugs} />
  );
}

function GenreQuestion({ viewerId, close, next }: Props & { next: (slugs: string[]) => void }) {
  const client = useQueryClient();
  const options = useQuery(genres);
  const saved = useQuery(preferences(viewerId));
  const [draft, setDraft] = useState<string[] | null>(null);
  const selected = draft ?? saved.data?.genreIds ?? [];
  const max = LIMITS.likedGenres.max;
  function advance(ids: string[]) {
    next(options.data?.filter((genre) => ids.includes(genre.id)).map((genre) => genre.slug) ?? []);
  }
  const update = useMutation({
    mutationFn: api.setPreferences,
    onSuccess: (data) => {
      client.setQueryData(preferences(viewerId).queryKey, data);
      void client.invalidateQueries({ queryKey: recommendations(viewerId).queryKey });
      advance(data.genreIds);
    },
  });
  return (
    <Dialog title="What do you like to read?" close={close}>
      <div className="welcome-question">
        <p className="question-step">Step 1 of 2</p>
        <p>Pick up to {max} genres for your recommendations. You can change them any time.</p>
        {(options.isPending || saved.isPending) && <Loading label="Loading genres…" />}
        {options.isError && <Problem error={options.error} retry={options.refetch} />}
        {saved.isError && <Problem error={saved.error} retry={saved.refetch} />}
        {options.data && saved.data && (
          <div role="group" aria-label="Favourite genres" className="genre-options">
            {options.data.map(({ id, name }) => {
              const active = selected.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  disabled={update.isPending || (!active && selected.length >= max)}
                  onClick={() =>
                    setDraft(active ? selected.filter((value) => value !== id) : [...selected, id])
                  }
                >
                  {active && <Check size={15} aria-hidden />}
                  {name}
                </button>
              );
            })}
          </div>
        )}
        <p className="muted" role="status">
          {selected.length} of {max} selected
        </p>
        {update.isError && (
          <p className="field-error" role="alert">
            We couldn’t save your genres. Try again or skip this step.
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="text-link"
            disabled={update.isPending}
            onClick={() => advance(saved.data?.genreIds ?? [])}
          >
            Skip
          </button>
          <button
            type="button"
            className="button primary"
            disabled={!options.data || !saved.data || update.isPending}
            onClick={() => update.mutate(selected)}
          >
            {update.isPending ? 'Saving…' : 'Continue'} <ArrowRight aria-hidden />
          </button>
        </div>
      </div>
    </Dialog>
  );
}

const maxBooks = 5;

function BookQuestion({ viewerId, close, slugs }: Props & { slugs: string[] }) {
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const term = useDebouncedValue(search.trim(), 300);
  const filter = new URLSearchParams();
  if (term) filter.set('q', term);
  else {
    if (slugs.length) filter.set('genres', slugs.join(','));
    filter.set('sort', 'rating');
  }
  filter.set('limit', '12');
  const waiting = term !== search.trim();
  const results = useQuery({
    queryKey: ['books', 'welcome', viewerId, filter.toString()],
    queryFn: ({ signal }) => api.books(filter.toString(), null, signal),
    enabled: !waiting,
  });
  // Keep selections across searches. Existing favourites never count against these five.
  const [chosen, setChosen] = useState<Book[]>([]);
  const [failed, setFailed] = useState(false);
  function remove(book: Book) {
    setChosen(chosen.filter((item) => item.id !== book.id));
    setFailed(false);
  }
  const save = useMutation({
    mutationFn: async (books: Book[]) => {
      const writes = await Promise.allSettled(books.map((book) => api.setFavourite(book.id, true)));
      return books.filter((_, index) => writes[index]?.status === 'rejected');
    },
    onSuccess: (unsaved) => {
      void client.invalidateQueries({ queryKey: ['books'] });
      if (!unsaved.length) close();
      else {
        setChosen(unsaved);
        setFailed(true);
      }
    },
  });
  return (
    <Dialog title="Any books you love?" close={close}>
      <div className="welcome-question">
        <p className="question-step">Step 2 of 2</p>
        <p>Pick up to {maxBooks} books to add to your favourites.</p>
        <label className="question-search">
          <Search size={19} aria-hidden />
          <input
            type="search"
            aria-label="Search by title or author"
            placeholder="Title or author"
            value={search}
            maxLength={LIMITS.searchQuery.max}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <p className="muted" role="status">
          {chosen.length} of {maxBooks} selected
        </p>
        {!!chosen.length && (
          <div className="tags">
            {chosen.map((book) => (
              <button
                type="button"
                key={book.id}
                className="chip"
                aria-label={`Remove ${book.title}`}
                disabled={save.isPending}
                onClick={() => remove(book)}
              >
                {book.title} <X aria-hidden />
              </button>
            ))}
          </div>
        )}
        {waiting || results.isPending ? (
          <Loading label="Looking for books…" />
        ) : results.isError ? (
          <Problem error={results.error} retry={results.refetch} />
        ) : !results.data.items.length ? (
          <p>No books found. Try another title or author.</p>
        ) : (
          <ul className="question-books" aria-label={term ? 'Search results' : 'Popular books'}>
            {results.data.items.map((book) => {
              const selected = chosen.some((item) => item.id === book.id);
              return (
                <li key={book.id}>
                  <button
                    type="button"
                    aria-pressed={selected || book.isFavourite}
                    disabled={
                      save.isPending || book.isFavourite || (!selected && chosen.length >= maxBooks)
                    }
                    onClick={() => (selected ? remove(book) : setChosen([...chosen, book]))}
                  >
                    <Cover book={book} />
                    <span>
                      <strong>{book.title}</strong>
                      <small>{book.authors.map((author) => author.name).join(', ')}</small>
                      {book.isFavourite && <small>Already in favourites</small>}
                    </span>
                    <Heart size={18} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {failed && (
          <p className="field-error" role="alert">
            We couldn’t save every favourite. Only the unsaved books are selected. Try again or skip
            to continue.
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="text-link" onClick={close}>
            Skip
          </button>
          <button
            type="button"
            className="button primary"
            disabled={save.isPending || !chosen.length}
            onClick={() => save.mutate(chosen)}
          >
            {save.isPending ? 'Saving…' : failed ? 'Try again' : 'Save favourites'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
