import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQueryClient } from '../src/api';
import { Description } from '../src/books/Description';
import { Home } from '../src/Home';
import { bookFixture as book } from './bookFixture';

const reader = { id: 'reader1', email: 'ada@example.com', name: 'Ada Reader', role: 'USER' };
const pick = { ...book, id: 'pick1', title: 'Silas Marner' };
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const page = (items: object[]) => Response.json({ items, nextCursor: null, total: items.length });

/** A server where `pick` leaves the recommendations once it is a favourite. */
function serve(user: typeof reader | null) {
  let saved = false;
  fetchMock.mockImplementation(async (url, init) => {
    if (url === '/api/auth/me') return Response.json({ user });
    if (url === '/api/shelves')
      return Response.json({ wantToRead: 4, reading: 1, read: 2, total: 7 });
    if (url === '/api/books?shelf=reading') return page([{ ...book, myShelf: 'READING' }]);
    if (url === '/api/books') return page([]);
    if (url === '/api/books/pick1/favourite' && init?.method === 'PUT') {
      saved = true;
      return Response.json({ isFavourite: true });
    }
    if (url === '/api/recommendations')
      return Response.json({
        personalised: !!user,
        items: saved ? [] : [pick],
        reasons: { pick1: { type: 'genre', name: 'Classics' } },
        booksNeeded: 0,
      });
    throw new Error(`Unexpected request to ${url}`);
  });
}

function openHome() {
  const router = createMemoryRouter([{ path: '*', Component: Home }]);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  cleanup();
  localStorage.clear();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('greets a signed-in reader with their own books instead of the landing page', async () => {
  serve(reader);
  const router = openHome();

  expect(await screen.findByRole('heading', { name: /^Good .+, Ada Reader/ })).toBeVisible();
  expect(screen.queryByText('A community library')).not.toBeInTheDocument();
  const shortcuts = screen.getByRole('navigation', { name: 'Your books' });
  expect(await within(shortcuts).findByRole('link', { name: '4 Want to read' })).toHaveAttribute(
    'href',
    '/my-books?tab=want-to-read',
  );
  const reading = await screen.findByRole('region', { name: 'Continue reading' });
  expect(within(reading).getByRole('heading', { name: book.title })).toBeVisible();

  await userEvent.type(screen.getByRole('searchbox'), ' eliot {Enter}');
  expect(router.state.location).toMatchObject({ pathname: '/library', search: '?q=eliot' });
});

it('keeps the landing page for guests', async () => {
  serve(null);
  openHome();

  expect(await screen.findByRole('region', { name: 'Discover something new' })).toBeVisible();
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A home for every reader.');
});

it('does not flash the landing page at a returning reader while the server wakes up', () => {
  localStorage.setItem('shelf:signed-in', '1');
  fetchMock.mockReturnValue(new Promise(() => {}));
  openHome();

  expect(screen.getByText('Opening your library…')).toBeVisible();
  expect(screen.queryByText('A community library')).not.toBeInTheDocument();
});

it('leaves a recommended book where it is when the reader favourites it', async () => {
  serve(reader);
  openHome();
  const picks = await screen.findByRole('region', { name: 'Recommended for you' });

  await userEvent.click(within(picks).getByRole('button', { name: 'Favourite Silas Marner' }));

  await vi.waitFor(() =>
    expect(within(picks).getByRole('button', { name: 'Favourite Silas Marner' })).toHaveAttribute(
      'aria-pressed',
      'true',
    ),
  );
  const asked = fetchMock.mock.calls.filter(([url]) => url === '/api/recommendations');
  expect(asked).toHaveLength(1);
});

it('shortens a long description until the reader asks for more', async () => {
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(250);
  render(<Description text="A very long story." />);

  const more = screen.getByRole('button', { name: 'Read more' });
  expect(more).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(more);

  expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  expect(screen.getByText('A very long story.')).toHaveAttribute('data-shortened', 'false');
});

it('shows a short description in full, without a button', () => {
  render(<Description text="Short." />);

  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
