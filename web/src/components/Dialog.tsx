import { X } from 'lucide-react';
import { useLayoutEffect, useId, useRef, type ReactNode } from 'react';

export function Dialog({
  title,
  children,
  close,
  busy = false,
  anchor,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy?: boolean;
  anchor?: HTMLElement;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  // Keep a book menu near its trigger, including when its list of collections loads.
  useLayoutEffect(() => {
    if (!anchor) return;
    const dialog = ref.current!;
    function place() {
      if (window.innerWidth <= 610) {
        dialog.style.removeProperty('left');
        dialog.style.removeProperty('top');
        return;
      }
      const box = anchor!.getBoundingClientRect();
      const height = dialog.offsetHeight;
      const above = box.top - 8 - height;
      const below = box.bottom + 8;
      const top = below + height > innerHeight - 12 && above >= 12 ? above : below;
      dialog.style.top = `${Math.max(12, Math.min(top, innerHeight - height - 12))}px`;
      dialog.style.left = `${Math.max(12, Math.min(box.left, innerWidth - dialog.offsetWidth - 12))}px`;
    }
    place();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    observer?.observe(dialog);
    window.addEventListener('resize', place);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [anchor]);
  return (
    <dialog
      ref={ref}
      className={anchor ? 'book-menu' : undefined}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <div className="dialog-content">
        <div className="dialog-heading">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close"
            onClick={close}
            disabled={busy}
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
