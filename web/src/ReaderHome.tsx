import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Bookmark, CircleCheck, ClipboardCheck, Search } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import { LIMITS, type User } from '@book-library/shared';
import { bookList, recommendations, shelfCounts } from './api';
import { RecommendationRow } from './catalog/RecommendationRow';
import { Loading } from './components/Feedback';
import { BookRow, GenreShelf, HomeEnd, RecentBooks } from './HomeSections';
import './styles/reader-home.css';
import './styles/welcome.css';

const WelcomeQuestions = lazy(() => import('./components/WelcomeQuestions'));

const shortcuts = [
  { tab: 'reading', label: 'Reading', count: 'reading', icon: BookOpen },
  { tab: 'want-to-read', label: 'Want to read', count: 'wantToRead', icon: Bookmark },
  { tab: 'read', label: 'Read', count: 'read', icon: CircleCheck },
] as const;

function greeting(hour: number) {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** Holds the page's shape while we find out who is signed in. */
export function ReaderHomePlaceholder() {
  return (
    <div className="home reader-home">
      <title>Home · Shelf</title>
      <div className="reader-band">
        <div className="wrap">
          <Loading label="Opening your library…" />
        </div>
      </div>
    </div>
  );
}

/**
 * Home for someone who is signed in. They know what Shelf is, so it starts with
 * their own books instead of the introduction on the landing page.
 */
export function ReaderHome({ user }: { user: User }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const client = useQueryClient();
  const [questionsOpen, setQuestionsOpen] = useState(!!state?.welcome);
  const focusPicks = useRef(false);
  // Consume the registration flag immediately so refresh and Back never reopen the questions.
  useEffect(() => {
    if (state?.welcome) navigate('/', { replace: true, state: null, preventScrollReset: true });
  }, [state, navigate]);

  const moderator = user.role !== 'USER';
  const counts = useQuery(shelfCounts(user.id));
  const reading = useInfiniteQuery(bookList('shelf=reading', user.id));
  const queue = useInfiniteQuery({ ...bookList('status=pending', user.id), enabled: moderator });
  const { data: picks, isFetching: refreshingPicks } = useQuery(recommendations(user.id));
  const booksNeeded = picks && !picks.personalised ? picks.booksNeeded : 0;
  const current = reading.data?.pages[0]?.items.slice(0, 6) ?? [];
  const waiting = queue.data?.pages[0]?.total ?? 0;
  const shown = [...current, ...(booksNeeded ? [] : (picks?.items ?? []))].map((book) => book.id);

  function finishQuestions() {
    focusPicks.current = true;
    setQuestionsOpen(false);
    void client.invalidateQueries(
      { queryKey: recommendations(user.id).queryKey },
      { cancelRefetch: false },
    );
  }
  useEffect(() => {
    if (!focusPicks.current || questionsOpen || refreshingPicks) return;
    focusPicks.current = false;
    const heading = document.getElementById('recommendations-heading');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: 'start' });
  }, [questionsOpen, refreshingPicks]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    navigate(term ? `/library?${new URLSearchParams({ q: term })}` : '/library');
  }

  return (
    <div className="home reader-home">
      <title>Home · Shelf</title>
      <section className="reader-band" aria-labelledby="reader-heading">
        <div className="wrap">
          <h1 id="reader-heading">
            {greeting(new Date().getHours())}, {user.name}
          </h1>
          <form className="reader-search" role="search" onSubmit={search}>
            <Search size={20} aria-hidden />
            <input
              type="search"
              name="q"
              aria-label="Search the library"
              placeholder="Find your next book"
              maxLength={LIMITS.searchQuery.max}
            />
            <button className="button" type="submit">
              Search
            </button>
          </form>
          <nav className="reader-shortcuts" aria-label="Your books">
            {shortcuts.map(({ tab, label, count, icon: Icon }) => (
              <Link key={tab} to={`/my-books?tab=${tab}`}>
                <Icon size={19} aria-hidden />
                <strong>{counts.data?.[count] ?? '–'}</strong> {label}
              </Link>
            ))}
            {waiting > 0 && (
              <Link className="reader-queue" to="/review-queue">
                <ClipboardCheck size={19} aria-hidden />
                <strong>{waiting}</strong> To review
              </Link>
            )}
          </nav>
        </div>
      </section>

      <div className="wrap">
        {!!current.length && (
          <BookRow
            id="reading-heading"
            heading="Continue reading"
            books={current}
            signedIn
            action={{ label: 'My books', to: '/my-books' }}
          />
        )}
        {picks && (booksNeeded > 0 || !!picks.items.length) && (
          <RecommendationRow
            heading="Recommended for you"
            books={picks.items}
            signedIn
            returnTo="/"
            booksNeeded={booksNeeded}
            reasons={picks.personalised ? picks.reasons : undefined}
            chooseGenres={() => setQuestionsOpen(true)}
          />
        )}
        <RecentBooks viewerId={user.id} enabled exclude={shown} />
        <GenreShelf />
        <HomeEnd moderator={moderator} />
      </div>
      {questionsOpen && (
        <Suspense fallback={<Loading label="Loading questions…" />}>
          <WelcomeQuestions viewerId={user.id} close={finishQuestions} />
        </Suspense>
      )}
    </div>
  );
}
