import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, LogOut, Plus, UserRound } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import { api, changeSession, genres, session } from '../api';
import { Loading, Problem } from './Feedback';

const roleLabels = { ADMIN: 'Administrator', VOLUNTEER: 'Volunteer', USER: 'Reader' };

function GenreMenu() {
  const query = useQuery(genres);
  if (query.isPending) return <Loading label="Loading genres…" />;
  if (query.isError) return <Problem error={query.error} retry={query.refetch} />;
  return (
    <div className="genre-links">
      {query.data.map((g) => (
        <Link key={g.id} to={`/library?genres=${encodeURIComponent(g.slug)}`}>
          {g.name}
          <span>{g.bookCount}</span>
        </Link>
      ))}
    </div>
  );
}

export function Header() {
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { data: user } = useQuery(session);
  const [menu, setMenu] = useState<'account' | 'genres' | null>(null);
  const header = useRef<HTMLElement>(null);
  const onAuthPage = ['/register', '/login'].includes(location.pathname);
  const filters = new URLSearchParams(location.search);
  const mine = filters.get('mine') === 'true';
  const favourites = filters.get('favourites') === 'true';
  const showQueue = user && user.role !== 'USER';
  const authState = onAuthPage ? location.state : { returnTo: location.pathname + location.search };
  const logout = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      setMenu(null);
      changeSession(client, null);
      navigate('/', { replace: true });
    },
  });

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
            className="nav-link home-link"
            aria-current={location.pathname === '/' ? 'page' : undefined}
            to="/"
          >
            Home
          </Link>
          <Link
            className="nav-link"
            aria-current={
              location.pathname === '/library' && !mine && !favourites ? 'page' : undefined
            }
            to="/library"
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
          {user && (
            <>
              <Link
                className="nav-link"
                aria-current={location.pathname === '/shelves' ? 'page' : undefined}
                to="/shelves"
              >
                My shelves
              </Link>
              <Link
                className="nav-link contributions-link"
                aria-current={mine && !favourites ? 'page' : undefined}
                to="/library?mine=true"
              >
                My books
              </Link>
              <Link
                className="nav-link"
                aria-current={favourites ? 'page' : undefined}
                to="/library?favourites=true"
              >
                Favourites
              </Link>
              {showQueue && (
                <Link
                  className="nav-link queue-link"
                  to="/review-queue"
                  aria-current={location.pathname === '/review-queue' ? 'page' : undefined}
                >
                  Review queue
                </Link>
              )}
              {user.role === 'ADMIN' && (
                <Link
                  className="nav-link people-link"
                  to="/people"
                  aria-current={location.pathname === '/people' ? 'page' : undefined}
                >
                  People
                </Link>
              )}
            </>
          )}
        </nav>
        <div className="account">
          {user ? (
            <>
              <Link className="button primary" to="/books/new">
                <Plus />
                {user.role === 'USER' ? 'Suggest a book' : 'Add book'}
              </Link>
              <div className="drop" data-menu="account">
                <button
                  className="account-toggle"
                  aria-label="Account menu"
                  aria-expanded={menu === 'account'}
                  onClick={() => setMenu(menu === 'account' ? null : 'account')}
                >
                  <span>{user.name.trim().slice(0, 1).toUpperCase() || <UserRound />}</span>
                  <ChevronDown size={15} />
                </button>
                {menu === 'account' && (
                  <div className="popover user-menu">
                    <strong>{user.name}</strong>
                    <small>{roleLabels[user.role]}</small>
                    <Link to="/shelves">My shelves</Link>
                    <Link to="/library?mine=true">My books</Link>
                    <Link to="/library?favourites=true">Favourites</Link>
                    {showQueue && <Link to="/review-queue">Review queue</Link>}
                    {user.role === 'ADMIN' && <Link to="/people">People</Link>}
                    <button disabled={logout.isPending} onClick={() => logout.mutate()}>
                      <LogOut size={16} />
                      Sign out
                    </button>
                    {logout.isError && (
                      <p className="field-error" role="alert">
                        Couldn’t sign out. Try again.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <Link className="nav-link" to="/login" state={authState}>
                Sign in
              </Link>
              <Link className="button primary" to="/register" state={authState}>
                Create account
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
