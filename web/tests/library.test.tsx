import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import type { Book, ManagedUser, Review, ShelfStatus, User } from '@book-library/shared';
import { routes } from '../src/App';
import { createQueryClient } from '../src/api';
import { bookFixture } from './bookFixture';

const reader: User = { id: 'user1', name: 'June', email: 'june@example.com', role: 'USER' };
const volunteer: User = { id: 'user2', name: 'Lee', email: 'lee@example.com', role: 'VOLUNTEER' };
const admin: User = { id: 'user3', name: 'Kai', email: 'kai@example.com', role: 'ADMIN' };
const fiction = {
  id: '0766e5ee-deb7-4d30-a811-fbbc3a32b519',
  name: 'Fiction',
  slug: 'fiction',
  bookCount: 1,
};
const history = {
  ...fiction,
  id: 'a16f0e7f-a725-4b25-a6de-c64fb0c3487b',
  slug: 'history',
  name: 'History',
};
const book: Book = {
  ...bookFixture,
  genres: [fiction],
  createdBy: reader,
};
const page = { items: [book], total: 1, nextCursor: null };
const otherBook: Book = { ...book, id: 'second-book', title: 'Silas Marner' };
const review: Review = {
  id: 'review-1',
  author: reader,
  createdAt: book.createdAt,
  updatedAt: book.createdAt,
  rating: 4,
  body: 'A memorable cast',
  permissions: { canDelete: false },
  replies: [
    {
      id: 'reply-1',
      author: { id: 'other', name: 'Robin' },
      createdAt: book.createdAt,
      body: 'Especially Dorothea',
      permissions: { canDelete: false },
    },
  ],
};
const fetchMock = vi.fn<typeof fetch>();

// jsdom exposes the dialog element without its native modal methods.
HTMLDialogElement.prototype.showModal ??= function () {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function () {
  this.open = false;
};

function openPage(path: string, user: User | null = null) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const client = createQueryClient();
  client.setQueryData(['session'], user);
  client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, interact: userEvent.setup() };
}

async function chooseStatus(
  interact: ReturnType<typeof userEvent.setup>,
  trigger: HTMLElement,
  choice: string,
) {
  await interact.click(trigger);
  const dialog = await screen.findByRole('dialog');
  await interact.click(within(dialog).getByRole('button', { name: choice }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('scrollTo', vi.fn());
  fetchMock.mockImplementation(async (input) => {
    switch (String(input).split('?')[0]) {
      case '/api/genres':
        return Response.json({ items: [fiction, history] });
      case '/api/authors':
        return Response.json({ items: book.authors });
      case '/api/books':
        return Response.json(page);
      case '/api/recommendations':
        return Response.json({ personalised: false, items: [], reasons: {}, booksNeeded: 3 });
      case '/api/preferences':
        return Response.json({ genreIds: [] });
      case '/api/collections':
      case `/api/books/${book.id}/related`:
      case '/api/books/similar':
        return Response.json({ items: [] });
      case `/api/books/${book.id}`:
        return Response.json(book);
      default:
        throw new Error(`Unexpected request to ${input}`);
    }
  });
});
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

it('shows the homepage immediately and reuses the first page when entering the library', async () => {
  const { interact, router } = openPage('/');
  expect(screen.getByRole('heading', { level: 1, name: 'A home for every reader.' })).toBeVisible();
  expect(await screen.findByRole('link', { name: /Middlemarch/ })).toBeVisible();
  await interact.click(screen.getByRole('link', { name: 'Explore the library' }));
  expect(router.state.location.pathname).toBe('/library');
  expect(screen.getByRole('searchbox')).toBeVisible();
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/books')).toHaveLength(1);
  await interact.click(screen.getByRole('link', { name: 'Shelf home' }));
  expect(screen.getByRole('heading', { name: 'Browse by genre' })).toBeVisible();
});

it('shows discovery picks once and keeps the route home through related books', async () => {
  fetchMock.mockImplementation(async (url) => {
    switch (url) {
      case '/api/recommendations':
        return Response.json({ personalised: false, items: [book] });
      case '/api/books':
        return Response.json({ ...page, items: [book, otherBook], total: 2 });
      case `/api/books/${book.id}`:
        return Response.json(book);
      case `/api/books/${book.id}/related`:
        return Response.json({ items: [otherBook] });
      case `/api/books/${otherBook.id}`:
        return Response.json(otherBook);
      case `/api/books/${otherBook.id}/related`:
        return Response.json({ items: [] });
      default:
        throw new Error(`Unexpected request to ${url}`);
    }
  });
  const { interact, router } = openPage('/');
  const picks = await screen.findByRole('region', { name: 'Discover something new' });
  await screen.findByRole('link', { name: /Silas Marner/ });
  expect(screen.getAllByRole('link', { name: /Middlemarch/ })).toHaveLength(1);
  expect(within(picks).queryByRole('button', { name: /Add to my books/ })).not.toBeInTheDocument();
  await interact.click(within(picks).getByRole('link'));
  const related = await screen.findByRole('region', { name: 'You might also like' });
  await interact.click(within(related).getByRole('link', { name: /Silas Marner/ }));
  expect(await screen.findByRole('heading', { name: 'Silas Marner', level: 1 })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'You might also like' })).not.toBeInTheDocument();
  await interact.click(screen.getByRole('link', { name: 'Back to home' }));
  expect(router.state.location.pathname).toBe('/');
});

it('refreshes personal picks after shelving a book and forgets them on sign-out', async () => {
  let shelved = false;
  let signedIn = true;
  fetchMock.mockImplementation(async (url) => {
    if (url === '/api/collections') return Response.json({ items: [] });
    if (url === '/api/books')
      return Response.json({
        ...page,
        items: [{ ...otherBook, myShelf: shelved ? 'READING' : null }],
      });
    if (url === '/api/recommendations') {
      if (!signedIn) return Response.json({ personalised: false, items: [book] });
      return Response.json({
        personalised: shelved,
        items: [shelved ? book : otherBook],
        booksNeeded: shelved ? 0 : 1,
        reasons: { [book.id]: { type: 'author', name: 'George Eliot' } },
      });
    }
    if (url === `/api/books/${otherBook.id}/shelf`) {
      shelved = true;
      return Response.json({ shelf: 'READING' });
    }
    if (url === '/api/auth/logout') {
      signedIn = false;
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
  const { interact } = openPage('/', reader);
  const personal = await screen.findByRole('region', { name: 'Recommended for you' });
  expect(within(personal).getByText(/1 more book and/)).toBeVisible();
  expect(within(personal).queryByRole('list')).not.toBeInTheDocument();
  await chooseStatus(
    interact,
    await screen.findByRole('button', { name: 'Add to my books for Silas Marner' }),
    'Reading',
  );
  expect(await within(personal).findByRole('link', { name: /Middlemarch/ })).toBeVisible();
  expect(within(personal).getByText('More by George Eliot')).toBeVisible();
  expect(within(personal).queryByRole('link', { name: /Silas Marner/ })).not.toBeInTheDocument();
  await interact.click(screen.getByRole('button', { name: 'Account menu' }));
  await interact.click(screen.getByRole('button', { name: 'Sign out' }));
  const guest = await screen.findByRole('region', { name: 'Discover something new' });
  expect(within(guest).queryByRole('button', { name: /Add to my books/ })).not.toBeInTheDocument();
  expect(screen.queryByText('Recommended for you')).not.toBeInTheDocument();
});

it('keeps the catalog and book usable if recommendations fail', async () => {
  fetchMock.mockImplementation(async (url) => {
    if (url === '/api/books') return Response.json(page);
    if (url === `/api/books/${book.id}`) return Response.json(book);
    return new Response(null, { status: 503 });
  });
  const { interact } = openPage('/');
  await interact.click(await screen.findByRole('link', { name: /Middlemarch/ }));
  expect(await screen.findByRole('heading', { level: 1, name: book.title })).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(`/api/books/${book.id}/related`, expect.anything());
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByText('You might also like')).not.toBeInTheDocument();
});

it('lets readers browse featured genres and expand the rest of the catalog', async () => {
  const { interact, router } = openPage('/');
  expect(screen.getByRole('link', { name: 'Science Fiction' })).toHaveAttribute(
    'href',
    '/library?genres=science-fiction',
  );
  expect(screen.queryByRole('link', { name: 'History' })).not.toBeInTheDocument();
  await interact.click(screen.getByRole('button', { name: 'All genres', expanded: false }));
  await interact.click(await screen.findByRole('link', { name: 'History' }));
  expect(router.state.location.pathname).toBe('/library');
  expect(router.state.location.search).toBe('?genres=history');
  expect(await screen.findByRole('button', { name: 'Remove History' })).toBeVisible();
});

it('opens a surprise book from the catalog and takes the reader back home', async () => {
  const { interact, router } = openPage('/');
  await screen.findByRole('link', { name: /Middlemarch/ });
  await interact.click(screen.getByRole('button', { name: 'Surprise me' }));
  expect(router.state.location.pathname).toBe(`/books/${book.id}`);
  await interact.click(await screen.findByRole('link', { name: 'Back to home' }));
  expect(router.state.location.pathname).toBe('/');
});

it('keeps navigation available when there are no recent books', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ items: [], total: 0, nextCursor: null }));
  openPage('/');
  expect(await screen.findByText(/waiting for its first book/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Surprise me' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Suggest a title' })).toHaveAttribute(
    'href',
    '/books/new',
  );
});

it('preserves filters in shared library links from before the homepage', async () => {
  const { router } = openPage('/?q=middle&genres=fiction&sort=title');
  expect(await screen.findByRole('searchbox')).toHaveValue('middle');
  expect(router.state.location.pathname).toBe('/library');
  expect(router.state.location.search).toBe('?q=middle&genres=fiction&sort=title');
});

it('combines search and genre filters and restores them after viewing a book', async () => {
  const { interact, router } = openPage('/library');
  expect(screen.queryByRole('link', { name: 'Favourites' })).not.toBeInTheDocument();
  await interact.type(screen.getByRole('searchbox'), 'midd{Enter}');
  await interact.click(screen.getByRole('button', { name: 'Filters' }));
  await interact.click(await screen.findByLabelText('Fiction'));
  await interact.click(screen.getByRole('button', { name: 'Apply filters' }));
  expect(router.state.location.search).toBe('?q=midd&genres=fiction');
  await interact.click(await screen.findByRole('link', { name: /Middlemarch/ }));
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Middlemarch');
  expect(screen.queryByRole('link', { name: 'Edit book' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Favourite Middlemarch' })).not.toBeInTheDocument();
  await interact.click(screen.getByRole('link', { name: 'Back to library' }));
  expect(screen.getByRole('searchbox')).toHaveValue('midd');
  expect(screen.getByRole('button', { name: 'Remove Fiction' })).toBeInTheDocument();
});

it('asks a guest to sign in before requesting private favourites', async () => {
  openPage('/?favourites=true');
  expect(await screen.findByText('Sign in to see your favourites.')).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('keeps reading data private and preserves the tab on a legacy link', async () => {
  const { router } = openPage('/shelves?shelf=reading');
  await screen.findByLabelText('Email address');
  expect(router.state.location.state).toEqual({ returnTo: '/my-books?tab=reading' });
  expect(screen.queryByRole('link', { name: 'My books' })).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('changes the reading status, refreshes counts and removes a book independently of favourites', async () => {
  let shelf: ShelfStatus | null = 'WANT_TO_READ';
  const endpoint = `/api/books/${book.id}/shelf`;
  fetchMock.mockImplementation(async (url, init) => {
    if (url === endpoint) {
      shelf = init?.method === 'DELETE' ? null : JSON.parse(String(init?.body)).shelf;
      return Response.json({ shelf });
    }
    if (url === '/api/collections') return Response.json({ items: [] });
    if (url === '/api/shelves') {
      return Response.json({
        wantToRead: Number(shelf === 'WANT_TO_READ'),
        reading: Number(shelf === 'READING'),
        read: Number(shelf === 'READ'),
        total: Number(!!shelf),
      });
    }
    const current = new URL(String(url), 'http://localhost').searchParams.get('shelf');
    const matches =
      shelf && (current === 'any' || current === shelf.toLowerCase().replaceAll('_', '-'));
    const items = matches ? [{ ...book, isFavourite: true, myShelf: shelf }] : [];
    return Response.json({ items, total: items.length, nextCursor: null });
  });
  const { interact } = openPage('/shelves?shelf=want-to-read', reader);
  const picker = (label: string) =>
    screen.findByRole('button', { name: label + ' for Middlemarch' });
  await chooseStatus(interact, await picker('Want to read'), 'Reading');
  expect(await screen.findByText('No books here yet')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(
    endpoint,
    expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ shelf: 'READING' }),
    }),
  );
  await interact.click(await screen.findByRole('link', { name: 'Reading 1' }));
  expect(await picker('Reading')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Favourite Middlemarch' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await chooseStatus(interact, await picker('Reading'), 'Remove from My books');
  await screen.findByRole('link', { name: 'All 0' });
  expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: 'DELETE' }));
  expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/favourite'))).toBe(false);
});

it('retains the original reading status after a failed shelf update', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ...book, myShelf: 'READ' }));
  const { interact } = openPage(`/books/${book.id}`, reader);
  const trigger = await screen.findByRole('button', { name: 'Read for Middlemarch' });
  await interact.click(trigger);
  await screen.findByLabelText('New collection');
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await interact.click(screen.getByRole('button', { name: 'Reading' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t update My books');
  expect(screen.getByRole('button', { name: 'Read', pressed: true })).toBeEnabled();
  expect(trigger).toHaveTextContent('Read');
});

it('opens legacy contributions in My suggestions and keeps all three tabs private', async () => {
  fetchMock.mockImplementation(async (url) => {
    if (url === '/api/books?mine=true&status=rejected')
      return Response.json({
        ...page,
        items: [
          {
            ...book,
            status: 'REJECTED',
            rejectionReason: 'Please include the year.',
            permissions: { canEdit: true, canDelete: true, canReview: false },
          },
        ],
      });
    return Response.json({ items: [], total: 0, nextCursor: null });
  });
  const { router, interact } = openPage('/library?mine=true', reader);
  expect(await screen.findByRole('heading', { name: 'My suggestions' })).toBeVisible();
  expect(router.state.location.pathname).toBe('/my-suggestions');
  await screen.findByText('No suggestions are waiting for review.');
  await interact.click(screen.getByRole('link', { name: 'Approved' }));
  await screen.findByText('No approved suggestions.');
  await interact.click(screen.getByRole('link', { name: 'Rejected' }));
  expect(await screen.findByText('Please include the year.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Edit and resubmit' })).toHaveAttribute(
    'href',
    `/books/${book.id}/edit`,
  );
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(
    ['pending', 'approved', 'rejected'].map((status) => '/api/books?mine=true&status=' + status),
  );
});

it('retries a failed membership update with the full selection without creating a duplicate collection', async () => {
  const current = { id: 'current', name: 'Classics' };
  const newGroup = { id: 'new', name: 'Book club' };
  const groups = [current];
  const reading = { ...book, myShelf: 'READING', myCollections: [current] };
  const endpoint = `/api/books/${book.id}/collections`;
  let failed = false;
  fetchMock.mockImplementation(async (url, init) => {
    if (url === '/api/books') return Response.json({ ...page, items: [reading] });
    if (url === '/api/collections' && init?.method === 'POST') {
      groups.push(newGroup);
      return Response.json(newGroup, { status: 201 });
    }
    if (url === '/api/collections')
      return Response.json({ items: groups.map((group) => ({ ...group, bookCount: 1 })) });
    if (url === endpoint && !failed) {
      failed = true;
      return new Response(null, { status: 503 });
    }
    if (url === endpoint) return Response.json({ shelf: 'READING', collections: groups });
    throw new Error(`Unexpected request to ${url}`);
  });
  const { interact } = openPage('/library', reader);
  await interact.click(await screen.findByRole('button', { name: 'Reading for Middlemarch' }));
  await interact.type(await screen.findByLabelText('New collection'), newGroup.name);
  await interact.click(screen.getByRole('button', { name: 'Create and add' }));
  await screen.findByRole('alert');
  for (const group of groups)
    expect(screen.getByRole('checkbox', { name: group.name })).toBeChecked();
  await interact.click(screen.getByRole('button', { name: 'Save collections' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  const updates = fetchMock.mock.calls.filter(([url]) => url === endpoint);
  expect(updates).toHaveLength(2);
  for (const [, init] of updates)
    expect(init).toMatchObject({
      method: 'PUT',
      body: JSON.stringify({ collectionIds: ['current', 'new'] }),
    });
});

it('preserves the name and the selected filter when a collection rename conflicts', async () => {
  const id = 'classics';
  const error = 'You already have a collection with this name.';
  fetchMock.mockImplementation(async (url, init) => {
    if (url === '/api/collections')
      return Response.json({ items: [{ id, name: 'Classics', bookCount: 1 }] });
    if (url === '/api/shelves')
      return Response.json({ total: 1, read: 1, reading: 0, wantToRead: 0 });
    if (init?.method === 'PUT')
      return Response.json({ error: { code: 'NAME_TAKEN', message: error } }, { status: 409 });
    return Response.json(page);
  });
  const { interact, router } = openPage('/my-books?tab=read&collection=classics', reader);
  await interact.click(await screen.findByRole('button', { name: 'Rename' }));
  const name = screen.getByRole('textbox', { name: 'Collection name' });
  await interact.clear(name);
  await interact.type(name, 'Book club');
  await interact.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(error);
  expect(name).toHaveValue('Book club');
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/books?shelf=read&collection=classics',
    expect.anything(),
  );
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/collections/classics',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ name: 'Book club' }) }),
  );
  expect(router.state.location.search).toBe('?tab=read&collection=classics');
});

it.each([reader, volunteer])(
  'does not request account details for a $role visiting People',
  async (user) => {
    openPage('/people', user);
    expect(await screen.findByText('Only administrators can manage people.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'People' })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it('lets admins search, confirm promotions and demotions, and never edit another administrator', async () => {
  const person: ManagedUser = { ...reader, createdAt: book.createdAt, canChangeRole: true };
  const manager: ManagedUser = { ...admin, createdAt: book.createdAt, canChangeRole: false };
  const rolePath = `/api/users/${person.id}/role`;
  fetchMock.mockImplementation(async (url, init) => {
    if (url === rolePath) {
      person.role = JSON.parse(String(init?.body)).role;
      return Response.json(person);
    }
    const items = url === '/api/users' ? [person, manager] : [person];
    return Response.json({ items, total: items.length, nextCursor: null });
  });
  const { interact } = openPage('/people', admin);
  await screen.findByText('Administrator');
  expect(screen.getAllByRole('combobox')).toHaveLength(1);
  await interact.type(screen.getByRole('searchbox'), reader.email);
  await screen.findByText('1 person');
  expect(fetchMock).toHaveBeenCalledWith('/api/users?q=june%40example.com', expect.anything());
  const select = screen.getByRole('combobox', { name: /Role for June/ });
  for (const role of ['VOLUNTEER', 'USER']) {
    const original = person.role;
    await interact.selectOptions(select, role);
    const confirm = within(screen.getByRole('dialog'));
    expect(person.role).toBe(original);
    await interact.click(confirm.getByRole('button', { name: 'Change role' }));
    await waitFor(() => expect(select).toHaveValue(role));
    expect(fetchMock).toHaveBeenCalledWith(
      rolePath,
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ role }),
      }),
    );
  }
});

it('shows similar titles after typing settles and keeps the draft when shelving an existing book', async () => {
  const { interact } = openPage('/books/new', reader);
  const title = await screen.findByLabelText('Title');
  await screen.findByLabelText('Fiction');
  const url = '/api/books/similar?title=Middle+March';
  let saved = false;
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).endsWith('/shelf')) {
      saved = true;
      return Response.json({ shelf: 'READ' });
    }
    if (input === '/api/genres') return Response.json({ items: [fiction] });
    if (input === '/api/collections') return Response.json({ items: [] });
    if (input !== url || init?.method) throw new Error('Unexpected book operation');
    return Response.json({ items: [{ ...book, myShelf: saved ? 'READ' : null }] });
  });
  fireEvent.change(title, { target: { value: 'M' } });
  fireEvent.change(title, { target: { value: ' Middle March ' } });
  expect(fetchMock).not.toHaveBeenCalledWith(url, expect.anything());
  const hint = await screen.findByRole('region', { name: 'Is it one of these?' });
  expect(within(hint).getByRole('link')).toHaveAttribute('href', `/books/${book.id}`);
  await chooseStatus(
    interact,
    within(hint).getByRole('button', { name: 'Add to my books for Middlemarch' }),
    'Read',
  );
  expect(await within(hint).findByRole('button', { name: 'Read for Middlemarch' })).toBeEnabled();
  expect(saved).toBe(true);
  expect(title).toHaveValue(' Middle March ');
  expect(screen.getByRole('button', { name: 'Suggest a book' })).toBeEnabled();
  await interact.clear(title);
  expect(hint).not.toBeInTheDocument();
});

it('saves a book from the catalog and removes it from the favourites list on the detail page', async () => {
  let saved = false;
  const endpoint = `/api/books/${book.id}/favourite`;
  fetchMock.mockImplementation(async (url, init) => {
    if (url === endpoint) {
      saved = init?.method === 'PUT';
      return Response.json({ isFavourite: saved });
    }
    const item = { ...book, isFavourite: saved };
    if (url === '/api/collections') return Response.json({ items: [] });
    if (url === '/api/shelves')
      return Response.json({ total: 0, reading: 0, read: 0, wantToRead: 0 });
    if (url === `/api/books/${book.id}`) return Response.json(item);
    if (url === `/api/books/${book.id}/related`) return Response.json({ items: [] });
    const items = url === '/api/books?favourites=true' && !saved ? [] : [item];
    return Response.json({ items, total: items.length, nextCursor: null });
  });
  const { interact } = openPage('/library', reader);
  const toggle = (pressed: boolean) =>
    screen.findByRole('button', { name: 'Favourite Middlemarch', pressed });
  await interact.click(await toggle(false));
  await toggle(true);
  expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: 'PUT' }));
  await interact.click(screen.getByRole('link', { name: 'My books' }));
  await interact.click(await screen.findByRole('link', { name: 'Favourites 1' }));
  expect(fetchMock).toHaveBeenCalledWith('/api/books?favourites=true', expect.anything());
  await interact.click(await screen.findByRole('link', { name: /Middlemarch/ }));
  await screen.findByRole('heading', { level: 1, name: book.title });
  await interact.click(await toggle(true));
  await toggle(false);
  expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: 'DELETE' }));
  await interact.click(screen.getByRole('link', { name: 'Back to my books' }));
  expect(await screen.findByRole('heading', { name: 'No favourites yet' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Favourites 0' })).toBeVisible();
});

it('keeps the original favourite state if a save fails', async () => {
  const { interact } = openPage('/library', reader);
  const toggle = await screen.findByRole('button', { name: 'Favourite Middlemarch' });
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await interact.click(toggle);
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t update favourites');
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(toggle).toBeEnabled();
});

it('passes an opaque cursor unchanged and starts a new page when the sort changes', async () => {
  const cursor = 'page/+2=';
  fetchMock.mockResolvedValueOnce(Response.json({ ...page, total: 2, nextCursor: cursor }));
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...page, items: [{ ...book, id: 'different' }], total: 2 }),
  );
  const { interact } = openPage('/library?q=middle');
  await interact.click(await screen.findByRole('button', { name: /Load more/ }));
  const next = new URL(String(fetchMock.mock.calls[1]?.[0]), 'http://localhost');
  expect(next.searchParams.get('cursor')).toBe(cursor);
  expect(next.searchParams.get('q')).toBe('middle');
  await interact.selectOptions(screen.getByLabelText('Sort books'), 'title');
  await waitFor(() =>
    expect(fetchMock).toHaveBeenLastCalledWith('/api/books?q=middle&sort=title', expect.anything()),
  );
});

it('checks names as the reader types and allows clearing an optional last name', async () => {
  const { interact } = openPage('/register');
  const first = await screen.findByLabelText('First name');
  const last = screen.getByLabelText('Last name (optional)');
  expect(first).toBeRequired();
  expect(last).not.toBeRequired();
  expect(first).toHaveAttribute('autocomplete', 'given-name');
  expect(last).toHaveAttribute('autocomplete', 'family-name');
  await interact.type(last, 'Reader2');
  expect(await screen.findByRole('alert')).toHaveTextContent('Use letters');
  expect(last).toHaveAttribute('aria-invalid', 'true');
  expect(last).toHaveAccessibleDescription(/Use letters/);
  await interact.clear(last);
  await waitFor(() => expect(last).toHaveAttribute('aria-invalid', 'false'));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('validates registration and displays duplicate email errors from the API', async () => {
  const { interact } = openPage('/register');
  const submit = await screen.findByRole('button', { name: 'Create account' });
  await interact.click(submit);
  expect(await screen.findByText('First name is required')).toBeVisible();
  expect(screen.getByLabelText('Last name (optional)')).toHaveAttribute('aria-invalid', 'false');
  expect(fetchMock).not.toHaveBeenCalled();
  await interact.type(screen.getByLabelText('First name'), reader.name);
  await interact.type(screen.getByLabelText('Last name (optional)'), '  O’Neill ');
  await interact.type(screen.getByLabelText('Email address'), reader.email);
  await interact.type(screen.getByLabelText('Password'), 'example-password');
  fetchMock.mockResolvedValueOnce(
    Response.json({ error: { code: 'EMAIL_TAKEN', message: 'Email in use' } }, { status: 409 }),
  );
  await interact.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('Email in use');
  expect(screen.getByLabelText('Email address')).toHaveAccessibleDescription('Email in use');
  const registration = fetchMock.mock.calls.find(([url]) => url === '/api/auth/register');
  const body = JSON.parse(String(registration?.[1]?.body));
  expect(body).toMatchObject({ firstName: reader.name, lastName: 'O’Neill' });
  expect(body).not.toHaveProperty('name');
});

it('restores a protected route after signing in and refreshes the account controls', async () => {
  const { interact, router } = openPage('/books/new');
  await interact.type(await screen.findByLabelText('Email address'), reader.email);
  expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Last name (optional)')).not.toBeInTheDocument();
  await interact.type(screen.getByLabelText('Password'), 'example-password');
  fetchMock.mockResolvedValueOnce(Response.json({ user: reader }));
  await interact.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByLabelText('Title')).toBeVisible();
  expect(router.state.location.pathname).toBe('/books/new');
  expect(screen.getByRole('button', { name: 'Account menu' })).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('registers with a first name alone and lets readers skip both welcome questions', async () => {
  const { interact, router } = openPage('/register');
  await interact.type(await screen.findByLabelText('First name'), reader.name);
  await interact.type(screen.getByLabelText('Email address'), reader.email);
  await interact.type(screen.getByLabelText('Password'), 'example-password');
  fetchMock.mockResolvedValueOnce(Response.json({ user: reader }, { status: 201 }));
  await interact.click(screen.getByRole('button', { name: 'Create account' }));
  const first = await screen.findByRole('dialog', { name: 'What do you like to read?' });
  const registration = fetchMock.mock.calls.find(([url]) => url === '/api/auth/register');
  const body = JSON.parse(String(registration?.[1]?.body));
  expect(body.firstName).toBe(reader.name);
  expect(body).not.toHaveProperty('lastName');
  await interact.click(await within(first).findByRole('button', { name: 'Fiction' }));
  await interact.click(within(first).getByRole('button', { name: 'Skip' }));
  const second = await screen.findByRole('dialog', { name: 'Any books you love?' });
  await interact.click(await within(second).findByRole('button', { name: /Middlemarch/ }));
  await interact.click(within(second).getByRole('button', { name: 'Skip' }));
  expect(fetchMock).toHaveBeenCalledWith('/api/books?sort=rating&limit=12', expect.anything());
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  await waitFor(() =>
    expect(screen.getByRole('heading', { name: 'Recommended for you' })).toHaveFocus(),
  );
  expect(router.state.location.state).toBeNull();
  await interact.click(screen.getByRole('link', { name: 'Library' }));
  await interact.click(screen.getByRole('link', { name: 'Shelf home' }));
  await screen.findByRole('heading', { name: 'Recommended for you' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('keeps the original genres when saving fails and the reader skips ahead', async () => {
  const { interact } = openPage('/', reader);
  const choose = await screen.findByRole('button', { name: 'Choose your genres' });
  fetchMock.mockResolvedValueOnce(Response.json({ items: [fiction, history] }));
  fetchMock.mockResolvedValueOnce(Response.json({ genreIds: [fiction.id] }));
  await interact.click(choose);
  const dialog = within(await screen.findByRole('dialog'));
  expect(await dialog.findByRole('button', { name: 'Fiction', pressed: true })).toBeVisible();
  await interact.click(dialog.getByRole('button', { name: 'History' }));
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await interact.click(dialog.getByRole('button', { name: 'Continue' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('couldn’t save your genres');
  await interact.click(dialog.getByRole('button', { name: 'Skip' }));
  expect(await within(await screen.findByRole('dialog')).findByRole('searchbox')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/books?genres=fiction&sort=rating&limit=12',
    expect.anything(),
  );
  await interact.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('saves genres, keeps choices across searches and retries only the failed favourite', async () => {
  let personalised = false;
  let firstAttempt = true;
  const firstSave = `/api/books/${book.id}/favourite`;
  const secondSave = `/api/books/${otherBook.id}/favourite`;
  fetchMock.mockImplementation(async (url, init) => {
    if (url === '/api/genres') return Response.json({ items: [fiction, history] });
    if (url === '/api/preferences') {
      if (init?.method === 'PUT') personalised = true;
      return Response.json({ genreIds: personalised ? [history.id] : [] });
    }
    if (url === '/api/recommendations')
      return Response.json({
        personalised,
        items: [book],
        booksNeeded: personalised ? 0 : 3,
        reasons: { [book.id]: { type: 'genre', name: 'History' } },
      });
    if (url === '/api/books' || url === '/api/books?genres=history&sort=rating&limit=12')
      return Response.json(page);
    if (url === '/api/books?q=silas&limit=12')
      return Response.json({ ...page, items: [otherBook] });
    if (url === secondSave && firstAttempt) {
      firstAttempt = false;
      return new Response(null, { status: 503 });
    }
    if (url === firstSave || url === secondSave) return Response.json({ isFavourite: true });
    throw new Error(`Unexpected request to ${url}`);
  });
  const { interact } = openPage('/', reader);
  await interact.click(await screen.findByRole('button', { name: 'Choose your genres' }));
  await interact.click(await screen.findByRole('button', { name: 'History' }));
  await interact.click(screen.getByRole('button', { name: 'Continue' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Any books you love?' }));
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/preferences',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ genreIds: [history.id] }) }),
  );
  await interact.click(await dialog.findByRole('button', { name: /Middlemarch/ }));
  await interact.type(dialog.getByRole('searchbox'), 'silas');
  await interact.click(await dialog.findByRole('button', { name: /Silas Marner/ }));
  await interact.click(dialog.getByRole('button', { name: 'Save favourites' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('unsaved books');
  expect(dialog.getByText('1 of 5 selected')).toBeVisible();
  await interact.click(dialog.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(fetchMock.mock.calls.filter(([url]) => url === firstSave)).toHaveLength(1);
  expect(fetchMock.mock.calls.filter(([url]) => url === secondSave)).toHaveLength(2);
  expect(screen.getByText('Because you like History')).toBeVisible();
});

it('requires a title, author and genre, accepts a new author and preserves a blank year as null', async () => {
  // A debounced similarity lookup may finish on either side of the submit.
  fetchMock.mockImplementation(async (url, init) => {
    if (url === '/api/genres') return Response.json({ items: [fiction] });
    if (String(url).startsWith('/api/authors?')) return Response.json({ items: [] });
    if (String(url).startsWith('/api/books/similar?')) return new Response(null, { status: 503 });
    if (url === '/api/books' && init?.method === 'POST') {
      return Response.json({ ...book, title: 'Half Moon', status: 'PENDING' }, { status: 201 });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
  const { interact } = openPage('/books/new', reader);
  const submit = await screen.findByRole('button', { name: 'Suggest a book' });
  await screen.findByLabelText('Fiction');
  await interact.click(submit);
  expect(await screen.findByText('Title is required')).toBeVisible();
  expect(screen.getByText('Add at least one author')).toBeVisible();
  expect(screen.getByText('Choose at least one genre')).toBeVisible();
  await interact.type(screen.getByLabelText('Title'), 'Half Moon');
  await interact.type(screen.getByRole('combobox', { name: 'Authors' }), 'Mary  Read{Enter}');
  await interact.click(screen.getByLabelText('Fiction'));
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith('/api/books/similar?title=Half+Moon', expect.anything()),
  );
  await interact.click(submit);
  expect(await screen.findByRole('heading', { name: 'Half Moon' })).toBeVisible();
  expect(screen.getByText('Submitted for review')).toBeVisible();
  expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/related'))).toBe(false);
  expect(screen.queryByRole('button', { name: 'Write a review' })).not.toBeInTheDocument();
  const post = fetchMock.mock.calls.find(
    ([url, init]) => url === '/api/books' && init?.method === 'POST',
  );
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    title: 'Half Moon',
    authors: ['Mary Read'],
    genreIds: [fiction.id],
    publishedYear: null,
    description: '',
    coverUrl: '',
  });
});

it('sends a complete replacement when editing and waits for explicit delete confirmation', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...book,
      status: 'PENDING',
      permissions: { canEdit: true, canDelete: true, canReview: false },
    }),
  );
  const { interact } = openPage(`/books/${book.id}/edit`, reader);
  const title = await screen.findByLabelText('Title');
  await interact.clear(title);
  await interact.type(title, 'Middlemarch revised');
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...book,
      title: 'Middlemarch revised',
      status: 'PENDING',
      permissions: { canEdit: true, canDelete: true, canReview: false },
    }),
  );
  await interact.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByRole('heading', { name: 'Middlemarch revised' });
  const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(JSON.parse(String(put?.[1]?.body))).toMatchObject({
    authors: ['George Eliot'],
    genreIds: [fiction.id],
    publishedYear: 1871,
    title: 'Middlemarch revised',
  });
  await interact.click(screen.getByRole('button', { name: 'Delete' }));
  const dialog = screen.getByRole('dialog');
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await interact.click(within(dialog).getByRole('button', { name: 'Delete book' }));
  await screen.findByRole('searchbox');
  expect(fetchMock).toHaveBeenCalledWith(
    `/api/books/${book.id}`,
    expect.objectContaining({ method: 'DELETE' }),
  );
});

it('honors viewer permissions even if the book creator matches the current user', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...book, permissions: { canEdit: false, canDelete: false, canReview: false } }),
  );
  openPage(`/books/${book.id}/edit`, reader);
  expect(await screen.findByText(/permission to edit/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
});

it('keeps readers out of the review queue without requesting private suggestions', async () => {
  openPage('/review-queue', reader);
  expect(await screen.findByText(/Only volunteers and administrators/)).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Review queue' })).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('shows the reason on a rejected suggestion and sends corrections back for review', async () => {
  const rejected = {
    ...book,
    status: 'REJECTED',
    rejectionReason: 'Please include the year.',
    permissions: { canEdit: true, canDelete: true, canReview: false },
  };
  fetchMock.mockResolvedValueOnce(Response.json(rejected));
  const { interact } = openPage(`/books/${book.id}`, reader);
  expect(await screen.findByText(rejected.rejectionReason)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Write a review' })).not.toBeInTheDocument();
  await interact.click(screen.getByRole('link', { name: 'Edit and resubmit' }));
  await screen.findByLabelText('Fiction');
  fetchMock.mockResolvedValueOnce(Response.json({ ...book, status: 'PENDING' }));
  await interact.click(screen.getByRole('button', { name: 'Resubmit for review' }));
  expect(await screen.findByText('Submitted for review')).toBeVisible();
  expect(screen.queryByText(rejected.rejectionReason)).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(
    `/api/books/${book.id}`,
    expect.objectContaining({ method: 'PUT' }),
  );
});

it('keeps rejection feedback after a failed request and removes the decision from the pending queue on success', async () => {
  const pending = {
    ...book,
    status: 'PENDING',
    permissions: { canEdit: true, canDelete: false, canReview: true },
  };
  let decided = false;
  fetchMock.mockImplementation(async (url, init) => {
    if (url === '/api/books?status=pending') {
      const items = decided ? [] : [pending];
      return Response.json({ items, total: items.length, nextCursor: null });
    }
    if (url === `/api/books/${book.id}/reject` && init?.method === 'POST') {
      if (!decided) {
        decided = true;
        return new Response(null, { status: 503 });
      }
      return Response.json({ ...pending, status: 'REJECTED' });
    }
    throw new Error('Unexpected request');
  });
  const { interact } = openPage('/review-queue', volunteer);
  await interact.click(await screen.findByRole('button', { name: 'Reject' }));
  const input = screen.getByRole('textbox', { name: /Feedback for the reader/ });
  await interact.type(input, '  Check the title  ');
  const submit = screen.getByRole('button', { name: 'Reject book' });
  await interact.click(submit);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(input).toHaveValue('  Check the title  ');
  await interact.click(submit);
  expect(await screen.findByText('No suggestions are waiting for review.')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(
    `/api/books/${book.id}/reject`,
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ reason: 'Check the title' }),
    }),
  );
});

it('approves a pending suggestion through the queue and refreshes the list', async () => {
  const pending = {
    ...book,
    status: 'PENDING',
    permissions: { canEdit: true, canDelete: false, canReview: true },
  };
  fetchMock
    .mockResolvedValueOnce(Response.json({ ...page, items: [pending] }))
    .mockResolvedValueOnce(Response.json(book))
    .mockResolvedValueOnce(Response.json({ items: [], total: 0, nextCursor: null }));
  const { interact } = openPage('/review-queue', volunteer);
  await interact.click(await screen.findByRole('button', { name: 'Approve' }));
  expect(await screen.findByText('No suggestions are waiting for review.')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(
    `/api/books/${book.id}/approve`,
    expect.objectContaining({ method: 'POST' }),
  );
});

it('shows the book title while the cover loads and if it fails', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...page, items: [{ ...book, coverUrl: 'https://example.org/cover.jpg' }] }),
  );
  openPage('/library');
  const card = await screen.findByRole('link', { name: /Middlemarch/ });
  const cover = card.querySelector('.cover')!;
  const image = cover.querySelector('img')!;
  expect(cover).toHaveTextContent('Middlemarch');
  fireEvent.load(image);
  expect(cover).not.toHaveTextContent('Middlemarch');
  fireEvent.error(image);
  expect(cover).toHaveTextContent('Middlemarch');
});

it('can sort the catalog by rating without a separate request for each book', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...page,
      items: [{ ...book, averageRating: 4.5, reviewCount: 2 }],
    }),
  );
  const { interact, router } = openPage('/library');
  expect(await screen.findByText('4.5')).toBeVisible();
  expect(screen.getByText('(2 reviews)')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await interact.selectOptions(screen.getByLabelText('Sort books'), 'rating');
  expect(router.state.location.search).toBe('?sort=rating');
  expect(fetchMock).toHaveBeenCalledWith('/api/books?sort=rating', expect.anything());
});

it('lets guests read replies and page through reviews without showing write controls', async () => {
  const cursor = 'next/page+=';
  fetchMock.mockImplementation(async (url) => {
    if (url === `/api/books/${book.id}`)
      return Response.json({ ...book, averageRating: 4, reviewCount: 2 });
    if (String(url).endsWith('/related')) return Response.json({ items: [] });
    if (String(url).endsWith('/reviews'))
      return Response.json({ items: [review], nextCursor: cursor, total: 2 });
    return Response.json({
      items: [{ ...review, id: 'review-2', body: 'Worth a reread', replies: [] }],
      nextCursor: null,
      total: 2,
    });
  });
  const { interact } = openPage(`/books/${book.id}`);
  expect(await screen.findByText('Especially Dorothea')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Sign in to review' })).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /^(reply|write a review|delete)/i }),
  ).not.toBeInTheDocument();
  await interact.click(screen.getByRole('button', { name: 'Load more reviews' }));
  expect(await screen.findByText('Worth a reread')).toBeVisible();
  expect(screen.getByText('A memorable cast')).toBeVisible();
  const request = new URL(String(fetchMock.mock.calls.at(-1)?.[0]), 'http://localhost');
  expect(request.searchParams.get('cursor')).toBe(cursor);
});

it('prefills an existing review, sends a numeric rating and honours reply permissions', async () => {
  const mine = { ...review, permissions: { canDelete: true } };
  const rated = { ...book, myReview: mine, averageRating: 4, reviewCount: 1 };
  fetchMock.mockImplementation(async (url) => {
    if (String(url).endsWith('/related')) return Response.json({ items: [] });
    if (String(url).endsWith('/reviews'))
      return Response.json({ items: [mine], nextCursor: null, total: 1 });
    return Response.json(rated);
  });
  const { interact } = openPage(`/books/${book.id}`, reader);
  await screen.findByText('Especially Dorothea');
  expect(screen.getByRole('button', { name: 'Delete review' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Delete reply' })).not.toBeInTheDocument();
  await interact.click(screen.getByRole('button', { name: 'Edit your review' }));
  expect(screen.getByRole('radio', { name: '4 stars' })).toBeChecked();
  expect(screen.getByRole('textbox')).toHaveValue(mine.body);
  await interact.click(screen.getByRole('radio', { name: '5 stars' }));
  const revised = { ...mine, rating: 5 };
  fetchMock.mockImplementation(async (url, options) => {
    if (options?.method === 'PUT') return Response.json(revised);
    if (String(url).endsWith('/related')) return Response.json({ items: [] });
    if (String(url).endsWith('/reviews'))
      return Response.json({ items: [revised], nextCursor: null, total: 1 });
    return Response.json({ ...rated, averageRating: 5, myReview: revised });
  });
  await interact.click(screen.getByRole('button', { name: 'Save review' }));
  expect(await screen.findByText('5.0')).toBeVisible();
  expect(screen.getByText('Especially Dorothea')).toBeVisible();
  const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(put?.[0]).toBe(`/api/books/${book.id}/reviews/mine`);
  expect(JSON.parse(String(put?.[1]?.body))).toEqual({ rating: 5, body: mine.body });
});

it('requires a star selection and keeps the draft if the review request fails', async () => {
  const { interact } = openPage(`/books/${book.id}`, reader);
  await interact.click(await screen.findByRole('button', { name: 'Write a review' }));
  const submit = screen.getByRole('button', { name: 'Post review' });
  await interact.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose a rating');
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  await interact.click(screen.getByRole('radio', { name: '4 stars' }));
  await interact.type(screen.getByRole('textbox'), 'Good read');
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await interact.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Check your connection and try again.',
  );
  expect(screen.getByRole('textbox')).toHaveValue('Good read');
});
