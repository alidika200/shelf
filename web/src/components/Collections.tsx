import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Folder, Pencil, Plus, Trash2 } from 'lucide-react';
import { LIMITS, type Collection } from '@book-library/shared';
import { api, collections, errorText } from '../api';
import { CollectionNameForm } from './CollectionNameForm';
import { Dialog } from './Dialog';
import { Loading, Problem } from './Feedback';

type Action = { kind: 'create' } | { kind: 'rename' | 'delete'; collection: Collection };

export function Collections({
  viewerId,
  selectedId,
  select,
}: {
  viewerId: string;
  selectedId: string | null;
  select: (id: string | null) => void;
}) {
  const query = useQuery(collections(viewerId));
  const [action, setAction] = useState<Action | null>(null);
  const selected = query.data?.find(({ id }) => id === selectedId);

  if (query.isPending) return <Loading label="Loading collections…" />;
  if (query.isError) return <Problem error={query.error} retry={query.refetch} />;
  return (
    <section className="collections" aria-label="Collections">
      <div className="collections-heading">
        <h2>Collections</h2>
        {query.data.length < LIMITS.collectionsPerUser.max && (
          <button
            type="button"
            className="button outline compact"
            onClick={() => setAction({ kind: 'create' })}
          >
            <Plus aria-hidden /> New collection
          </button>
        )}
      </div>
      {query.data.length || selectedId ? (
        <div className="collection-filters">
          <button type="button" aria-pressed={!selectedId} onClick={() => select(null)}>
            All collections
          </button>
          {query.data.map(({ id, name, bookCount }) => (
            <button
              type="button"
              key={id}
              aria-pressed={id === selectedId}
              onClick={() => select(id)}
            >
              <Folder size={16} aria-hidden /> {name} <span>{bookCount}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">Group your books by topic, book club or anything you like.</p>
      )}
      {selected && (
        <div className="collection-tools">
          <strong>{selected.name}</strong>
          <button type="button" onClick={() => setAction({ kind: 'rename', collection: selected })}>
            <Pencil size={15} aria-hidden /> Rename
          </button>
          <button
            type="button"
            className="destructive"
            onClick={() => setAction({ kind: 'delete', collection: selected })}
          >
            <Trash2 size={15} aria-hidden /> Delete
          </button>
        </div>
      )}
      {selectedId && !selected && (
        <p role="status">
          This collection is unavailable. Choose All collections to clear the filter.
        </p>
      )}
      {action && <CollectionDialog action={action} close={() => setAction(null)} select={select} />}
    </section>
  );
}

function CollectionDialog({
  action,
  close,
  select,
}: {
  action: Action;
  close: () => void;
  select: (id: string | null) => void;
}) {
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: async (name: string) => {
      if (action.kind === 'create') return api.createCollection(name);
      if (action.kind === 'rename') return api.renameCollection(action.collection.id, name);
      await api.deleteCollection(action.collection.id);
      return null;
    },
    onSuccess: async (saved) => {
      if (!saved) select(null);
      await client.invalidateQueries({ queryKey: ['books'] });
      if (saved && action.kind === 'create') select(saved.id);
      close();
    },
  });
  const busy = change.isPending;
  const titles = {
    create: 'New collection',
    rename: 'Rename collection',
    delete: 'Delete collection?',
  };
  return (
    <Dialog title={titles[action.kind]} close={close} busy={busy}>
      {action.kind === 'delete' ? (
        <>
          <p className="delete-copy">
            Delete <strong>{action.collection.name}</strong>? The books will stay in My books.
          </p>
          <div className="actions">
            <button type="button" className="button outline" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="button danger"
              onClick={() => change.mutate('')}
              disabled={busy}
            >
              {busy ? 'Deleting…' : 'Delete collection'}
            </button>
          </div>
        </>
      ) : (
        <CollectionNameForm
          initial={action.kind === 'rename' ? action.collection.name : ''}
          submitLabel={action.kind === 'create' ? 'Create collection' : 'Save changes'}
          busy={busy}
          save={(name) => change.mutate(name)}
        />
      )}
      {change.isError && (
        <p className="field-error" role="alert">
          {errorText(change.error)}
        </p>
      )}
    </Dialog>
  );
}
