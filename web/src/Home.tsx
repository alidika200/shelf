import { Fragment, lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ArrowUp, ChevronDown, Shuffle } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import { bookList, genres, recommendations, session } from './api';
import { BookCard } from './catalog/BookCard';
import { RecommendationRow } from './catalog/RecommendationRow';
import { Loading, Problem } from './components/Feedback';
import { HeroScene } from './motion/HeroScene';
import { useReveal } from './motion/useReveal';
import './styles/welcome.css';

const WelcomeQuestions = lazy(() => import('./components/WelcomeQuestions'));

// These six illustrated shortcuts work even while the server is starting up.
const featuredGenres = [
  { slug: 'classics', name: 'Classics' },
  { slug: 'fantasy', name: 'Fantasy' },
  { slug: 'mystery', name: 'Mystery' },
  { slug: 'romance', name: 'Romance' },
  { slug: 'science-fiction', name: 'Science Fiction' },
  { slug: 'adventure', name: 'Adventure' },
];

function GenreShelf() {
  const section = useReveal<HTMLElement>();
  const [expanded, setExpanded] = useState(false);
  const all = useQuery({ ...genres, enabled: expanded });
  const others = all.data?.filter((genre) => !featuredGenres.some((g) => g.slug === genre.slug));

  return (
    <section ref={section} className="library-section" aria-labelledby="genre-heading">
      <div className="section-heading">
        <h2 id="genre-heading">Browse by genre</h2>
        <button
          type="button"
          className="section-action"
          aria-expanded={expanded}
          aria-controls="more-genres"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show fewer' : 'All genres'}
          <ChevronDown size={17} aria-hidden />
        </button>
      </div>
      <div className="genre-tiles">
        {featuredGenres.map((genre) => (
          <Link
            key={genre.slug}
            className={`genre-tile ${genre.slug}`}
            to={`/library?genres=${genre.slug}`}
          >
            <span aria-hidden="true" />
            {genre.name}
          </Link>
        ))}
      </div>
      <div id="more-genres" hidden={!expanded}>
        {expanded && all.isPending && <Loading label="Loading genres…" />}
        {all.isError && <Problem error={all.error} retry={all.refetch} />}
        <div className="other-genres">
          {others?.map((genre) => (
            <Link
              key={genre.id}
              className="chip"
              to={`/library?genres=${encodeURIComponent(genre.slug)}`}
            >
              {genre.name}
            </Link>
          ))}
          {others?.length === 0 && <p className="muted">All available genres are shown above.</p>}
        </div>
      </div>
    </section>
  );
}

/** Words that rise into a line one after another. `from` continues the count. */
function RisingWords({ text, from = 0 }: { text: string; from?: number }) {
  return (
    <span className="rising-line">
      {text.split(' ').map((word, index) => (
        <Fragment key={word}>
          {index > 0 && ' '}
          <span className="rising-word" style={{ '--nth': from + index } as CSSProperties}>
            {word}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

export function Home() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const client = useQueryClient();
  const [questionsOpen, setQuestionsOpen] = useState(!!state?.welcome);
  const focusPicks = useRef(false);
  // Consume the registration flag immediately so refresh and Back never reopen the questions.
  useEffect(() => {
    if (state?.welcome) navigate('/', { replace: true, state: null, preventScrollReset: true });
  }, [state, navigate]);
  const recentSection = useReveal<HTMLElement>();
  const contribute = useReveal<HTMLElement>();
  const viewer = useQuery(session);
  const user = viewer.data;
  const moderator = user && user.role !== 'USER';
  const books = useInfiniteQuery({
    ...bookList('', user?.id),
    enabled: !viewer.isPending,
  });
  const { data: picks, isFetching: refreshingPicks } = useQuery({
    ...recommendations(user?.id),
    enabled: !viewer.isPending,
  });
  const booksNeeded = user && !picks?.personalised ? (picks?.booksNeeded ?? 0) : 0;
  function finishQuestions() {
    focusPicks.current = true;
    setQuestionsOpen(false);
    void client.invalidateQueries(
      { queryKey: recommendations(user?.id).queryKey },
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
  const recent = books.data?.pages[0]?.items;
  // Fill the second row from the same catalog page without repeating a recommendation.
  const latest = recent
    ?.filter((book) => booksNeeded || !picks?.items.some((pick) => pick.id === book.id))
    .slice(0, 6);

  function surprise() {
    if (!recent?.length) return;
    const pick = recent[Math.floor(Math.random() * recent.length)];
    if (pick) navigate(`/books/${pick.id}`, { state: { libraryUrl: '/' } });
  }

  return (
    <div className="home">
      <title>Shelf · A home for every reader</title>
      <section className="welcome" aria-labelledby="welcome-heading">
        <div className="wrap welcome-inner">
          <div className="welcome-copy">
            <p className="welcome-kicker">A community library</p>
            <h1 id="welcome-heading">
              <RisingWords text="A home for" />{' '}
              <em>
                <RisingWords text="every reader." from={3} />
              </em>
            </h1>
            <p className="welcome-intro">
              Discover new books, save your favourites, and share the stories you love with other
              readers.
            </p>
            <div className="welcome-actions">
              <Link className="button primary" to="/library">
                Explore the library <ArrowRight aria-hidden />
              </Link>
              <button
                className="button outline"
                type="button"
                onClick={surprise}
                disabled={!recent?.length}
              >
                <Shuffle aria-hidden /> Surprise me
              </button>
            </div>
          </div>
          <HeroScene />
        </div>
      </section>

      <div className="wrap">
        <GenreShelf />
        {picks && (booksNeeded > 0 || !!picks.items.length) && (
          <RecommendationRow
            heading={user ? 'Recommended for you' : 'Discover something new'}
            books={picks.items}
            signedIn={!!user}
            returnTo="/"
            booksNeeded={booksNeeded}
            reasons={user && picks.personalised ? picks.reasons : undefined}
            chooseGenres={user ? () => setQuestionsOpen(true) : undefined}
          />
        )}
        {(!recent?.length || !!latest?.length) && (
          <section ref={recentSection} className="library-section" aria-labelledby="recent-heading">
            <div className="section-heading">
              <h2 id="recent-heading">Recently added</h2>
              <Link className="section-action" to="/library">
                View all books <ArrowRight size={17} aria-hidden />
              </Link>
            </div>
            {books.isPending && <Loading label="Loading books…" />}
            {books.isError && <Problem error={books.error} retry={books.refetch} />}
            {recent?.length === 0 && (
              <p className="muted">The library is waiting for its first book.</p>
            )}
            {!!latest?.length && (
              <ul className="book-list grid">
                {latest.map((book) => (
                  <BookCard key={book.id} book={book} signedIn={!!user} eager={false} />
                ))}
              </ul>
            )}
          </section>
        )}

        <section ref={contribute} className="contribute" aria-labelledby="contribute-heading">
          <div>
            <h2 id="contribute-heading">Missing a book you love?</h2>
            <p>
              {moderator
                ? 'Add it to the library for everyone to discover.'
                : 'Suggest it for the library. A volunteer or admin will review it.'}
            </p>
            <Link className="button primary" to="/books/new">
              {moderator ? 'Add a title' : 'Suggest a title'} <ArrowRight aria-hidden />
            </Link>
          </div>
          <img src="/reading-hills.webp" alt="" width="1999" height="787" loading="lazy" />
        </section>
        <footer className="home-footer">
          <Link className="brand" to="/">
            <img src="/shelf.svg" alt="" width="32" height="28" /> Shelf
          </Link>
          <a className="section-action" href="#root">
            Back to top <ArrowUp size={16} aria-hidden />
          </a>
        </footer>
      </div>
      {questionsOpen && user && (
        <Suspense fallback={<Loading label="Loading questions…" />}>
          <WelcomeQuestions viewerId={user.id} close={finishQuestions} />
        </Suspense>
      )}
    </div>
  );
}
