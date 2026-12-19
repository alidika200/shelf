import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import type { Book, Page } from '@book-library/shared';
import { routes } from '../src/App';
import { createQueryClient } from '../src/api';
import { AUTO_PAGES } from '../src/catalog/CatalogPager';
import { bookFixture } from './bookFixture';

const SIZE = 24;
const fetchMock = vi.fn<typeof fetch>();
let total = 283;
let size = SIZE;

function book(index: number): Book {
  return { ...bookFixture, id: `book-${index}`, title: `Book ${index}` };
}

// Cursors are opaque to the client. Here they hold the offset of the next page.
function pageAt(url: URL): Page<Book> {
  const start = Number(url.searchParams.get('cursor')?.replace('after/', '') ?? 0);
  const end = Math.min(start + size, total);
  return {
    items: Array.from({ length: end - start }, (_, i) => book(start + i + 1)),
    nextCursor: end < total ? `after/${end}` : null,
    total,
  };
}

// The observers that are currently watching the marker below the list.
const watching = new Set<IntersectionObserverCallback>();
class Observer {
  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    margins.push(options?.rootMargin);
  }
  observe() {
    watching.add(this.callback);
  }
  disconnect() {
    watching.delete(this.callback);
  }
  unobserve() {
    this.disconnect();
  }
}
const margins: (string | undefined)[] = [];

// Reports the marker as near the viewport to every active observer, `times` in a row.
function reachEnd(times = 1) {
  act(() => {
    for (const callback of [...watching])
      for (let i = 0; i < times; i++)
        callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
  });
}

const listCalls = () =>
  fetchMock.mock.calls
    .map(([input]) => new URL(String(input), 'http://localhost'))
    .filter((url) => url.pathname === '/api/books');
const cards = () => screen.queryAllByRole('link', { name: /^Book \d+/ });
const status = () => screen.getByRole('status');

function openCatalog(path = '/library') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const client = createQueryClient();
  client.setQueryData(['session'], null);
  client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, interact: userEvent.setup() };
}

beforeEach(() => {
  total = 283;
  size = SIZE;
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('IntersectionObserver', Observer);
  fetchMock.mockImplementation(async (input) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname === '/api/books') return Response.json(pageAt(url));
    if (url.pathname === '/api/genres') return Response.json({ items: [] });
    throw new Error(`Unexpected request to ${input}`);
  });
});
afterEach(() => {
  cleanup();
  watching.clear();
  margins.length = 0;
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

it('loads the next page with the previous cursor and the same filters when the end is near', async () => {
  openCatalog('/library?q=book&sort=title');
  await waitFor(() => expect(cards()).toHaveLength(SIZE));
  expect(status()).toHaveTextContent('Showing 24 of 283 books');
  expect(listCalls()).toHaveLength(1);
  // Loading starts before the marker is on screen.
  expect(margins.at(-1)).toBe('0px 0px 800px');

  reachEnd();
  await waitFor(() => expect(cards()).toHaveLength(2 * SIZE));
  const [first, second] = listCalls();
  expect(first?.searchParams.has('cursor')).toBe(false);
  expect(second?.searchParams.get('cursor')).toBe('after/24');
  expect(second?.searchParams.get('q')).toBe('book');
  expect(second?.searchParams.get('sort')).toBe('title');
  expect(status()).toHaveTextContent('Showing 48 of 283 books');
  // Books added by scrolling leave focus where it was.
  expect(document.body).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Load more' })).toBeVisible();
});

it('announces loading and sends one request however often the end is reported', async () => {
  openCatalog();
  await waitFor(() => expect(cards()).toHaveLength(SIZE));
  let finish: (response: Response) => void = () => {};
  fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)));

  reachEnd(3);
  await waitFor(() => expect(status()).toHaveTextContent('Loading more books…'));
  expect(status()).toHaveAttribute('role', 'status');
  // The observer is disconnected while a page loads, and the button is inert.
  expect(watching.size).toBe(0);
  const button = screen.getByRole('button', { name: 'Loading…' });
  expect(button).toHaveAttribute('aria-disabled', 'true');
  await userEvent.setup().click(button);
  reachEnd();
  expect(listCalls()).toHaveLength(2);

  await act(async () => finish(Response.json(pageAt(listCalls()[1]!))));
  await waitFor(() => expect(cards()).toHaveLength(2 * SIZE));
  expect(listCalls()).toHaveLength(2);
  expect(watching.size).toBe(1);
});

it('stops at the last page and says so', async () => {
  total = 30;
  openCatalog();
  await waitFor(() => expect(cards()).toHaveLength(SIZE));
  reachEnd();
  await waitFor(() => expect(cards()).toHaveLength(30));
  expect(status()).toHaveTextContent('End of results · all 30 books shown');
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  expect(watching.size).toBe(0);
  reachEnd();
  expect(listCalls()).toHaveLength(2);
});

it('keeps the empty state and offers nothing to load when no books match', async () => {
  total = 0;
  openCatalog('/library?q=nothing');
  expect(await screen.findByRole('heading', { name: 'No books found' })).toBeVisible();
  expect(status()).toBeEmptyDOMElement();
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  expect(watching.size).toBe(0);
  expect(listCalls()).toHaveLength(1);
});

it('starts again from the first page when a filter changes', async () => {
  const { interact } = openCatalog('/library?q=book');
  await waitFor(() => expect(cards()).toHaveLength(SIZE));
  reachEnd();
  await waitFor(() => expect(cards()).toHaveLength(2 * SIZE));

  total = 100;
  await interact.selectOptions(screen.getByLabelText('Sort books'), 'year');
  await waitFor(() => expect(status()).toHaveTextContent('Showing 24 of 100 books'));
  expect(cards()).toHaveLength(SIZE);
  const latest = listCalls().at(-1);
  expect(latest?.search).toBe('?q=book&sort=year');

  reachEnd();
  await waitFor(() => expect(cards()).toHaveLength(2 * SIZE));
  const next = listCalls().at(-1);
  expect(next?.searchParams.get('cursor')).toBe('after/24');
  expect(next?.searchParams.get('sort')).toBe('year');
});

it('keeps the loaded books when a page fails and retries only when asked', async () => {
  const { interact } = openCatalog();
  await waitFor(() => expect(cards()).toHaveLength(SIZE));
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  reachEnd();

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('We couldn’t reach the library');
  expect(cards()).toHaveLength(SIZE);
  expect(status()).toHaveTextContent('Showing 24 of 283 books');
  // Scrolling does not retry a failed page.
  expect(watching.size).toBe(0);
  reachEnd();
  expect(listCalls()).toHaveLength(2);

  await interact.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(cards()).toHaveLength(2 * SIZE));
  expect(listCalls()).toHaveLength(3);
  expect(listCalls()[2]?.searchParams.get('cursor')).toBe('after/24');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  // The retry button is gone, so focus continues from the first new book.
  expect(screen.getByRole('link', { name: /^Book 25 / })).toHaveFocus();
  expect(watching.size).toBe(1);
});

it('pauses automatic loading after a run of pages and continues from the button', async () => {
  // Small pages keep the document light. The pause counts pages, not books.
  size = 3;
  const { interact } = openCatalog();
  for (let loaded = 1; loaded < AUTO_PAGES; loaded++) {
    await waitFor(() => expect(cards()).toHaveLength(loaded * size));
    reachEnd();
  }
  await waitFor(() => expect(cards()).toHaveLength(AUTO_PAGES * size));
  expect(watching.size).toBe(0);
  reachEnd();
  expect(listCalls()).toHaveLength(AUTO_PAGES);
  expect(status()).toHaveTextContent(`Showing ${AUTO_PAGES * size} of 283 books`);

  await interact.click(screen.getByRole('button', { name: 'Load more' }));
  await waitFor(() => expect(cards()).toHaveLength((AUTO_PAGES + 1) * size));
  const firstNew = new RegExp(`^Book ${AUTO_PAGES * size + 1} `);
  expect(screen.getByRole('link', { name: firstNew })).toHaveFocus();
  // Asking for more turns automatic loading back on.
  expect(watching.size).toBe(1);
});

it('falls back to the button when the browser has no IntersectionObserver', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const { interact } = openCatalog();
  await waitFor(() => expect(cards()).toHaveLength(SIZE));
  await interact.click(screen.getByRole('button', { name: 'Load more' }));
  await waitFor(() => expect(cards()).toHaveLength(2 * SIZE));
  expect(status()).toHaveTextContent('Showing 48 of 283 books');
});
