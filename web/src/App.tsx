import { lazy, Suspense } from 'react';
import { Outlet, ScrollRestoration, type RouteObject } from 'react-router';
import { Header } from './components/Header';
import { Loading, Missing } from './components/Feedback';
import { Catalog } from './catalog/Catalog';
import { BookDetails } from './books/BookDetails';

const AuthPage = lazy(() => import('./AuthPage'));
const BookEditor = lazy(() => import('./books/BookEditor'));
const ReviewQueue = lazy(() => import('./books/ReviewQueue'));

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
        <a href="/">Reload the library</a>
      </section>
    ),
    children: [
      { index: true, Component: Catalog },
      { path: 'login', element: <AuthPage mode="login" /> },
      { path: 'register', element: <AuthPage mode="register" /> },
      { path: 'books/new', Component: BookEditor },
      { path: 'review-queue', Component: ReviewQueue },
      { path: 'books/:id', Component: BookDetails },
      { path: 'books/:id/edit', Component: BookEditor },
      { path: '*', Component: Missing },
    ],
  },
];
