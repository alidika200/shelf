import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import type { Book, Review, User } from '@book-library/shared';
import { routes } from '../src/App';
import { createQueryClient } from '../src/api';
import { bookFixture } from './bookFixture';

const reader: User = { id: 'user1', name: 'June', email: 'june@example.com', role: 'USER' };
const volunteer: User = { id: 'user2', name: 'Lee', email: 'lee@example.com', role: 'VOLUNTEER' };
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

it('combines search and genre filters and restores them after viewing a book', async () => {
  const { interact, router } = openPage('/');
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

it('saves a book from the catalog and removes it from the favourites list on the detail page', async () => {
  let saved = false;
  const endpoint = `/api/books/${book.id}/favourite`;
  fetchMock.mockImplementation(async (url, init) => {
    if (url === endpoint) {
      saved = init?.method === 'PUT';
      return Response.json({ isFavourite: saved });
    }
    const item = { ...book, isFavourite: saved };
    if (url === `/api/books/${book.id}`) return Response.json(item);
    const items = url === '/api/books?favourites=true' && !saved ? [] : [item];
    return Response.json({ items, total: items.length, nextCursor: null });
  });
  const { interact } = openPage('/', reader);
  const toggle = (pressed: boolean) =>
    screen.findByRole('button', { name: 'Favourite Middlemarch', pressed });
  await interact.click(await toggle(false));
  await toggle(true);
  expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: 'PUT' }));
  await interact.click(screen.getByRole('link', { name: 'Favourites' }));
  expect(await screen.findByRole('heading', { name: /My favourites\s*1/ })).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith('/api/books?favourites=true', expect.anything());
  await interact.click(await screen.findByRole('link', { name: /Middlemarch/ }));
  await screen.findByRole('heading', { level: 1, name: book.title });
  await interact.click(await toggle(true));
  await toggle(false);
  expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: 'DELETE' }));
  await interact.click(screen.getByRole('link', { name: 'Back to library' }));
  expect(await screen.findByRole('heading', { name: 'No favourites yet' })).toBeVisible();
  expect(screen.getByRole('heading', { name: /My favourites/ })).toHaveTextContent('0');
});

it('keeps the original favourite state if a save fails', async () => {
  const { interact } = openPage('/', reader);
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
  const { interact } = openPage('/?q=middle');
  await interact.click(await screen.findByRole('button', { name: /Load more/ }));
  const next = new URL(String(fetchMock.mock.calls[1]?.[0]), 'http://localhost');
  expect(next.searchParams.get('cursor')).toBe(cursor);
  expect(next.searchParams.get('q')).toBe('middle');
  await interact.selectOptions(screen.getByLabelText('Sort books'), 'title');
  await waitFor(() =>
    expect(fetchMock).toHaveBeenLastCalledWith('/api/books?q=middle&sort=title', expect.anything()),
  );
});

it('validates registration and displays duplicate email errors from the API', async () => {
  const { interact } = openPage('/register');
  const submit = await screen.findByRole('button', { name: 'Create account' });
  await interact.click(submit);
  expect(await screen.findByText('Name is required')).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
  await interact.type(screen.getByLabelText('Name'), reader.name);
  await interact.type(screen.getByLabelText('Email address'), reader.email);
  await interact.type(screen.getByLabelText('Password'), 'example-password');
  fetchMock.mockResolvedValueOnce(
    Response.json({ error: { code: 'EMAIL_TAKEN', message: 'Email in use' } }, { status: 409 }),
  );
  await interact.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('Email in use');
});

it('restores a protected route after signing in and refreshes the account controls', async () => {
  const { interact, router } = openPage('/books/new');
  await interact.type(await screen.findByLabelText('Email address'), reader.email);
  await interact.type(screen.getByLabelText('Password'), 'example-password');
  fetchMock.mockResolvedValueOnce(Response.json({ user: reader }));
  await interact.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByLabelText('Title')).toBeVisible();
  expect(router.state.location.pathname).toBe('/books/new');
  expect(screen.getByRole('button', { name: 'Account menu' })).toBeVisible();
});

it('requires a title, author and genre, accepts a new author and preserves a blank year as null', async () => {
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
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...book, title: 'Half Moon', status: 'PENDING' }, { status: 201 }),
  );
  await interact.click(submit);
  expect(await screen.findByRole('heading', { name: 'Half Moon' })).toBeVisible();
  expect(screen.getByText('Submitted for review')).toBeVisible();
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
  openPage('/');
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
  const { interact, router } = openPage('/');
  expect(await screen.findByText('4.5')).toBeVisible();
  expect(screen.getByText('(2 reviews)')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await interact.selectOptions(screen.getByLabelText('Sort books'), 'rating');
  expect(router.state.location.search).toBe('?sort=rating');
  expect(fetchMock).toHaveBeenCalledWith('/api/books?sort=rating', expect.anything());
});

it('lets guests read replies and page through reviews without showing write controls', async () => {
  const cursor = 'next/page+=';
  fetchMock
    .mockResolvedValueOnce(Response.json({ ...book, averageRating: 4, reviewCount: 2 }))
    .mockResolvedValueOnce(Response.json({ items: [review], nextCursor: cursor, total: 2 }))
    .mockResolvedValueOnce(
      Response.json({
        items: [{ ...review, id: 'review-2', body: 'Worth a reread', replies: [] }],
        nextCursor: null,
        total: 2,
      }),
    );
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
  fetchMock
    .mockResolvedValueOnce(Response.json(rated))
    .mockResolvedValueOnce(Response.json({ items: [mine], nextCursor: null, total: 1 }));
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
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await interact.click(screen.getByRole('radio', { name: '4 stars' }));
  await interact.type(screen.getByRole('textbox'), 'Good read');
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await interact.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Check your connection and try again.',
  );
  expect(screen.getByRole('textbox')).toHaveValue('Good read');
});
