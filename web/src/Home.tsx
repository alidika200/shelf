import { Fragment, useEffect, type CSSProperties } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowRight, Shuffle } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { bookList, recommendations, session } from './api';
import { RecommendationRow } from './catalog/RecommendationRow';
import { GenreShelf, HomeEnd, RecentBooks } from './HomeSections';
import { HeroScene } from './motion/HeroScene';
import { ReaderHome, ReaderHomePlaceholder } from './ReaderHome';

// Only a hint for the first moments of a visit, before the server has answered.
// It says nothing about who is signed in and grants nothing.
const SIGNED_IN_HINT = 'shelf:signed-in';
function expectsReader() {
  try {
    return localStorage.getItem(SIGNED_IN_HINT) === '1';
  } catch {
    return false; // storage can be blocked
  }
}

/** The public landing page for guests, and a page of their own for readers. */
export function Home() {
  const viewer = useQuery(session);
  const user = viewer.data;
  useEffect(() => {
    if (viewer.isPending) return;
    try {
      if (user) localStorage.setItem(SIGNED_IN_HINT, '1');
      else localStorage.removeItem(SIGNED_IN_HINT);
    } catch {
      // The page works without the hint; a reader just sees the landing page first.
    }
  }, [viewer.isPending, user]);

  if (user) return <ReaderHome key={user.id} user={user} />;
  // A waking server can take a while. Guests get the landing page meanwhile, and
  // a returning reader does not see it flash by.
  if (viewer.isPending && expectsReader()) return <ReaderHomePlaceholder />;
  return <LandingPage ready={!viewer.isPending} />;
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

function LandingPage({ ready }: { ready: boolean }) {
  const navigate = useNavigate();
  const books = useInfiniteQuery({ ...bookList(''), enabled: ready });
  const { data: picks } = useQuery({ ...recommendations(), enabled: ready });
  const recent = books.data?.pages[0]?.items;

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
        {!!picks?.items.length && (
          <RecommendationRow
            heading="Discover something new"
            books={picks.items}
            signedIn={false}
            returnTo="/"
          />
        )}
        <RecentBooks enabled={ready} exclude={picks?.items.map((book) => book.id) ?? []} />
        <HomeEnd moderator={false} />
      </div>
    </div>
  );
}
