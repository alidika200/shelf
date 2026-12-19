import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, BookOpen, Check, ChevronDown, CircleCheck, Minus } from 'lucide-react';
import { LIMITS, SHELF_STATUSES, type Book, type ShelfStatus } from '@book-library/shared';
import { api, collections, errorText, refreshAfterSaving, session } from '../api';
import { CollectionNameForm } from './CollectionNameForm';
import { Dialog } from './Dialog';
import { Loading, Problem } from './Feedback';

export const shelfLabels = {
  WANT_TO_READ: 'Want to read',
  READING: 'Reading',
  READ: 'Read',
} satisfies Record<ShelfStatus, string>;

const icons = { WANT_TO_READ: Bookmark, READING: BookOpen, READ: CircleCheck };

export function ShelfControl({ book }: { book: Book }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const label = book.myShelf ? shelfLabels[book.myShelf] : 'Add to my books';
  return (
    <div className="shelf-control">
      <button
        className="shelf-picker"
        type="button"
        data-saved={!!book.myShelf}
        aria-label={`${label} for ${book.title}`}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <Bookmark size={16} fill={book.myShelf ? 'currentColor' : 'none'} aria-hidden />
        {label}
        <ChevronDown size={15} aria-hidden />
      </button>
      {anchor &&
        createPortal(
          <BookMenu book={book} anchor={anchor} close={() => setAnchor(null)} />,
          document.body,
        )}
    </div>
  );
}

type Change =
  { kind: 'status'; value: ShelfStatus | null } | { kind: 'collections'; newName?: string };

function BookMenu({ book, anchor, close }: { book: Book; anchor: HTMLElement; close: () => void }) {
  const client = useQueryClient();
  const { data: viewer } = useQuery(session);
  const groups = useQuery({ ...collections(viewer?.id ?? ''), enabled: !!viewer });
  const original = book.myCollections.map(({ id }) => id);
  const [chosen, setChosen] = useState(original);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const changed = chosen.length !== original.length || chosen.some((id) => !original.includes(id));
  const change = useMutation({
    mutationFn: async (action: Change): Promise<Partial<Book>> => {
      if (action.kind === 'status') {
        const { shelf } = await api.setShelf(book.id, action.value);
        // A book that leaves My books leaves every collection too.
        return shelf ? { myShelf: shelf } : { myShelf: null, myCollections: [] };
      }
      const ids = [...chosen];
      if (action.newName) {
        const created = await api.createCollection(action.newName);
        ids.push(created.id);
        // If saving membership fails, the collection exists. Allow a retry without re-creating it.
        setChosen(ids);
      }
      const saved = await api.setBookCollections(book.id, ids);
      return { myShelf: saved.shelf, myCollections: saved.collections };
    },
    onSuccess: async (saved) => {
      await refreshAfterSaving(client, book.id, saved);
      close();
    },
    onError: () => client.invalidateQueries({ queryKey: ['books', 'collections'] }),
  });
  const busy = change.isPending;
  return (
    <Dialog title={book.title} anchor={anchor} busy={busy} close={close}>
      <div className="reading-options" role="group" aria-label="Reading status">
        {SHELF_STATUSES.map((status) => {
          const Icon = icons[status];
          return (
            <button
              type="button"
              key={status}
              aria-pressed={status === book.myShelf}
              disabled={busy || changed}
              onClick={() =>
                status === book.myShelf ? close() : change.mutate({ kind: 'status', value: status })
              }
            >
              <Icon size={18} aria-hidden />
              {shelfLabels[status]}
              {status === book.myShelf && <Check size={18} aria-hidden />}
            </button>
          );
        })}
      </div>
      <section className="menu-collections" aria-label="Collections">
        <h3>Collections</h3>
        {groups.isPending && <Loading label="Loading collections…" />}
        {groups.isError && <Problem error={groups.error} retry={groups.refetch} />}
        {groups.data && (
          <>
            {!book.myShelf && (
              <p className="muted">Saving to a collection also adds this book to Want to read.</p>
            )}
            {!!groups.data.length && (
              <div className="collection-options">
                {groups.data.map(({ id, name }) => (
                  <label className="check" key={id}>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={chosen.includes(id)}
                      onChange={(event) => {
                        setConfirmRemove(false);
                        setChosen(
                          event.target.checked
                            ? [...chosen, id]
                            : chosen.filter((value) => value !== id),
                        );
                      }}
                    />
                    {name}
                  </label>
                ))}
              </div>
            )}
            {changed && (
              <button
                type="button"
                className="button primary compact save-collections"
                disabled={busy}
                onClick={() => change.mutate({ kind: 'collections' })}
              >
                Save collections
              </button>
            )}
            {groups.data.length < LIMITS.collectionsPerUser.max && (
              <CollectionNameForm
                submitLabel="Create and add"
                busy={busy}
                save={(newName) => change.mutate({ kind: 'collections', newName })}
              />
            )}
          </>
        )}
      </section>
      {book.myShelf && (
        <div className="remove-book">
          {confirmRemove && <p>Removing this book also removes it from your collections.</p>}
          <button
            type="button"
            disabled={busy || changed}
            onClick={() =>
              original.length && !confirmRemove
                ? setConfirmRemove(true)
                : change.mutate({ kind: 'status', value: null })
            }
          >
            <Minus size={16} aria-hidden />
            {confirmRemove ? 'Confirm removal' : 'Remove from My books'}
          </button>
        </div>
      )}
      {busy && (
        <p className="muted" role="status">
          Saving…
        </p>
      )}
      {change.isError && (
        <p className="field-error" role="alert">
          {change.variables.kind === 'status'
            ? 'Couldn’t update My books. Try again.'
            : errorText(change.error)}
        </p>
      )}
    </Dialog>
  );
}
