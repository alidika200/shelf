import { Suspense } from 'react';
import { Outlet, ScrollRestoration, type RouteObject } from 'react-router';
import { Header } from './components/Header';
import { Loading, Missing } from './components/Feedback';
import { Catalog } from './catalog/Catalog';
import { BookDetails } from './books/BookDetails';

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
      { path: 'books/:id', Component: BookDetails },
      { path: '*', Component: Missing },
    ],
  },
];
