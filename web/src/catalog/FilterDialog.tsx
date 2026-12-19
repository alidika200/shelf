import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LIMITS } from '@book-library/shared';
import { X } from 'lucide-react';
import { genres } from '../api';
import { AuthorPicker } from '../components/AuthorPicker';
import { Dialog } from '../components/Dialog';
import { Loading, Problem } from '../components/Feedback';
import type { Filters } from './filters';

type Props = {
  current: Filters;
  signedIn: boolean;
  apply: (filters: Filters) => void;
  close: () => void;
};

export function FilterDialog({ current, signedIn, apply, close }: Props) {
  const { data, isPending, error, refetch } = useQuery(genres);
  const [draft, setDraft] = useState(current);
  const invalidYears = !!(draft.yearFrom && draft.yearTo && +draft.yearFrom > +draft.yearTo);
  const update = (changes: Partial<Filters>) =>
    setDraft((previous) => ({ ...previous, ...changes }));
  return (
    <Dialog title="Filter books" close={close}>
      <form
        className="filter-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalidYears) apply(draft);
        }}
      >
        <fieldset>
          <legend>
            Genres <span>Match any selected</span>
          </legend>
          {isPending && <Loading label="Loading genres…" />}
          {error && <Problem error={error} retry={refetch} />}
          <div className="choices">
            {data?.map((g) => (
              <label className="choice" key={g.id}>
                <input
                  type="checkbox"
                  checked={draft.genres.includes(g.slug)}
                  onChange={(e) =>
                    update({
                      genres: e.target.checked
                        ? [...draft.genres, g.slug]
                        : draft.genres.filter((s) => s !== g.slug),
                    })
                  }
                />
                {g.name}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>Publication year</legend>
          <div className="years">
            <input
              type="number"
              aria-label="From year"
              placeholder="From"
              {...LIMITS.publishedYear}
              value={draft.yearFrom}
              onChange={(e) => update({ yearFrom: e.target.value })}
            />
            <span>–</span>
            <input
              type="number"
              aria-label="To year"
              placeholder="To"
              {...LIMITS.publishedYear}
              value={draft.yearTo}
              onChange={(e) => update({ yearTo: e.target.value })}
            />
          </div>
          {invalidYears && (
            <p className="field-error" role="alert">
              The end year must come after or match the start year.
            </p>
          )}
        </fieldset>
        <div className="field">
          <label htmlFor="filter-author">
            Author{!draft.authorId && <span id="filter-author-hint">Choose a suggestion</span>}
          </label>
          {draft.authorId ? (
            <button
              id="filter-author"
              className="chip"
              type="button"
              onClick={() => update({ authorId: '', authorName: '' })}
            >
              {draft.authorName || 'Selected author'}
              <X />
            </button>
          ) : (
            <AuthorPicker
              id="filter-author"
              onSelect={(a) => update({ authorId: a.id, authorName: a.name })}
            />
          )}
        </div>
        {signedIn && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={draft.mine}
                onChange={(e) => update({ mine: e.target.checked })}
              />
              Added by me
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={draft.favourites}
                onChange={(e) => update({ favourites: e.target.checked })}
              />
              My favourites
            </label>
          </>
        )}
        <div className="actions dialog-actions">
          <button
            type="button"
            className="text-link"
            onClick={() =>
              update({
                genres: [],
                authorId: '',
                authorName: '',
                yearFrom: '',
                yearTo: '',
                mine: false,
                favourites: false,
              })
            }
          >
            Reset filters
          </button>
          <button type="submit" className="button primary" disabled={invalidYears}>
            Apply filters
          </button>
        </div>
      </form>
    </Dialog>
  );
}
