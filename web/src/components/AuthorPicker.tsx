import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LIMITS, type Author } from '@book-library/shared';
import { Plus } from 'lucide-react';
import { authors } from '../api';

type Props = {
  id: string;
  errorId?: string;
  selected?: string[];
  onSelect: (author: Author) => void;
  onCreate?: (name: string) => void;
};

export function AuthorPicker({ id, errorId, selected = [], onSelect, onCreate }: Props) {
  const listId = useId();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const name = text.trim().replace(/\s+/g, ' ');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(name), 200);
    return () => clearTimeout(timer);
  }, [name]);
  const result = useQuery({ ...authors(search), enabled: open });
  const matches =
    result.data?.filter((a) => !selected.some((s) => s.toLowerCase() === a.name.toLowerCase())) ??
    [];
  const canAdd =
    !!onCreate &&
    name &&
    ![...matches.map((a) => a.name), ...selected].some(
      (s) => s.toLowerCase() === name.toLowerCase(),
    );
  const ready = search === name && !result.isPending;
  const exact = matches.findIndex((a) => a.name.toLowerCase() === name.toLowerCase());
  const count = (ready ? matches.length : 0) + (canAdd ? 1 : 0);

  useEffect(() => {
    if (open && active >= 0) {
      document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [active, listId, open]);

  function choose(index: number) {
    const author = ready ? matches[index] : undefined;
    if (author) onSelect(author);
    else if (canAdd) onCreate?.(name);
    else return;
    setText('');
    setActive(-1);
    setOpen(false);
  }

  return (
    <div className="author-picker">
      <input
        id={id}
        aria-label={onCreate ? 'Authors' : 'Author'}
        autoComplete="off"
        maxLength={LIMITS.authorName.max}
        value={text}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={!!errorId}
        aria-describedby={errorId ?? `${id}-hint`}
        placeholder={onCreate ? 'Search or type a new author' : 'Search authors'}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => {
          if (name && (onCreate || exact >= 0)) choose(exact);
          setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.preventDefault();
            e.stopPropagation();
            setText('');
            setActive(-1);
            setOpen(false);
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            setActive(
              e.key === 'ArrowDown' ? Math.min(count - 1, active + 1) : Math.max(-1, active - 1),
            );
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            if (open && active >= 0) choose(active);
            else if (exact >= 0 || canAdd) choose(exact);
            else if (ready && matches.length) choose(0);
          }
        }}
      />
      {open && (
        <ul
          className="suggestions"
          id={listId}
          role="listbox"
          aria-label="Author suggestions"
          onMouseDown={(event) => event.preventDefault()}
        >
          {ready &&
            matches.map((a, i) => (
              <li
                id={`${listId}-${i}`}
                key={a.id}
                role="option"
                aria-selected={active === i}
                onClick={() => choose(i)}
              >
                {a.name}
              </li>
            ))}
          {canAdd && (
            <li
              id={`${listId}-${count - 1}`}
              role="option"
              aria-selected={active === count - 1}
              onClick={() => choose(-1)}
            >
              <Plus size={16} />
              Add “{name}”
            </li>
          )}
          {!count && (
            <li className="muted">
              {!ready
                ? 'Searching…'
                : result.isError
                  ? 'Couldn’t load authors.'
                  : 'No matching authors'}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
