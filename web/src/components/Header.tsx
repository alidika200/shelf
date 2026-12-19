import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { genres } from '../api';
import { Loading, Problem } from './Feedback';

function GenreMenu() {
  const query = useQuery(genres);
  if (query.isPending) return <Loading label="Loading genres…" />;
  if (query.isError) return <Problem error={query.error} retry={query.refetch} />;
  return (
    <div className="genre-links">
      {query.data.map((g) => (
        <Link key={g.id} to={`/?genres=${encodeURIComponent(g.slug)}`}>
          {g.name}
          <span>{g.bookCount}</span>
        </Link>
      ))}
    </div>
  );
}

export function Header() {
  const location = useLocation();
  const [menu, setMenu] = useState<'genres' | null>(null);
  const header = useRef<HTMLElement>(null);
  const mine = new URLSearchParams(location.search).get('mine') === 'true';
  useEffect(() => setMenu(null), [location]);
  useEffect(() => {
    if (!menu) return;
    function dismiss(event: Event) {
      if (event.target instanceof Element && !event.target.closest(`[data-menu="${menu}"]`))
        setMenu(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        header.current?.querySelector<HTMLButtonElement>(`[data-menu="${menu}"] > button`)?.focus();
        setMenu(null);
      }
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [menu]);

  return (
    <header className="site-header" ref={header}>
      <div className="wrap header-inner">
        <Link className="brand" to="/" aria-label="Shelf home">
          <img src="/shelf.svg" alt="" width="38" height="34" />
          Shelf
        </Link>
        <nav aria-label="Library navigation" className="main-nav">
          <Link
            className="nav-link"
            aria-current={location.pathname === '/' && !mine ? 'page' : undefined}
            to="/"
          >
            Library
          </Link>
          <div className="drop" data-menu="genres">
            <button
              className="nav-link"
              aria-expanded={menu === 'genres'}
              onClick={() => setMenu(menu === 'genres' ? null : 'genres')}
            >
              Genres <ChevronDown size={15} />
            </button>
            {menu === 'genres' && (
              <div className="popover genre-menu">
                <GenreMenu />
              </div>
            )}
          </div>
        </nav>
      </div>
    </header>
  );
}
