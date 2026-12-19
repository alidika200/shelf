import { useId, useState } from 'react';
import { LIMITS, collectionInputSchema } from '@book-library/shared';

export function CollectionNameForm({
  initial = '',
  submitLabel,
  busy,
  save,
}: {
  initial?: string;
  submitLabel: string;
  busy: boolean;
  save: (name: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState(initial);
  const [error, setError] = useState('');
  return (
    <form
      className="collection-name"
      onSubmit={(event) => {
        event.preventDefault();
        // This form can open from a title match inside the book suggestion form.
        event.stopPropagation();
        const parsed = collectionInputSchema.safeParse({ name });
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? 'Enter a collection name.');
          return;
        }
        save(parsed.data.name);
      }}
    >
      <label htmlFor={id}>{initial ? 'Collection name' : 'New collection'}</label>
      <div>
        <input
          id={id}
          value={name}
          maxLength={LIMITS.collectionName.max}
          disabled={busy}
          placeholder="Collection name"
          aria-invalid={!!error}
          aria-describedby={error ? id + '-error' : undefined}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
        />
        <button type="submit" className="button primary compact" disabled={busy}>
          {submitLabel}
        </button>
      </div>
      {error && (
        <p id={id + '-error'} className="field-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
