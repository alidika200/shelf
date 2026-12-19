import { lazy, Suspense } from 'react';
import { Navigate, Outlet, ScrollRestoration, useLocation, type RouteObject } from 'react-router';
import { Header } from './components/Header';
import { Loading, Missing } from './components/Feedback';
import { Catalog } from './catalog/Catalog';
import { Home } from './Home';

const AuthPage = lazy(() => import('./AuthPage'));
const BookDetails = lazy(() => import('./books/BookDetails'));
const BookEditor = lazy(() => import('./books/BookEditor'));
const Suggestions = lazy(() => import('./books/Suggestions'));
const MyBooks = lazy(() => import('./MyBooks'));
const People = lazy(() => import('./People'));

function LegacyShelves() {
  const { search } = useLocation();
  const tab = new URLSearchParams(search).get('shelf');
  return <Navigate replace to={tab ? `/my-books?tab=${encodeURIComponent(tab)}` : '/my-books'} />;
}

function Library() {
  const params = new URLSearchParams(useLocation().search);
  // Keep combined catalog searches working while redirecting old navigation links.
  if (params.get('mine') === 'true' && params.size === 1)
    return <Navigate replace to="/my-suggestions" />;
  return <Catalog />;
}

function Index() {
  // Previously the library lived at /. Keep bookmarked searches and personal lists working.
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const catalogKeys = [
    'q',
    'genres',
    'authorId',
    'yearFrom',
    'yearTo',
    'mine',
    'favourites',
    'sort',
  ];
  if (catalogKeys.some((key) => params.has(key))) {
    return <Navigate replace to={{ pathname: '/library', search }} />;
  }
  return <Home />;
}

function App() {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main">
        <Suspense fallback={<Loading />}>
          <Outlet />
        </Suspense>
      </main>
      <ScrollRestoration getKey={(location) => location.pathname + location.search} />
    </>
  );
}

export const routes: RouteObject[] = [
  {
    path: '/',
    Component: App,
    errorElement: (
      <section className="wrap empty">
        <h1>Something went wrong.</h1>
        <a href="/library">Reload the library</a>
      </section>
    ),
    children: [
      { index: true, Component: Index },
      { path: 'library', Component: Library },
      { path: 'shelves', Component: LegacyShelves },
      { path: 'my-books', Component: MyBooks },
      { path: 'people', Component: People },
      { path: 'login', element: <AuthPage mode="login" /> },
      { path: 'register', element: <AuthPage mode="register" /> },
      { path: 'books/new', Component: BookEditor },
      { path: 'my-suggestions', element: <Suggestions mine /> },
      { path: 'review-queue', element: <Suggestions /> },
      { path: 'books/:id', Component: BookDetails },
      { path: 'books/:id/edit', Component: BookEditor },
      { path: '*', Component: Missing },
    ],
  },
];
