import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import type { Role } from '@book-library/shared';
import { Guide } from '../src/guide/Guide';

// jsdom has no modal methods. These copy the parts of the native dialog the guide relies on:
// focus moves in on opening, Escape asks to cancel, and closing returns focus.
let opener: Element | null = null;
HTMLDialogElement.prototype.showModal = function () {
  opener = document.activeElement;
  this.open = true;
  this.querySelector<HTMLElement>('button, a')?.focus();
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
  if (opener instanceof HTMLElement) opener.focus();
};
function cancelOnEscape(event: KeyboardEvent) {
  if (event.key === 'Escape')
    document
      .querySelector('dialog[open]')
      ?.dispatchEvent(new Event('cancel', { cancelable: true }));
}
document.addEventListener('keydown', cancelOnEscape);

afterEach(cleanup);

function renderGuide(role: Role | null, path = '/') {
  const router = createMemoryRouter([{ path: '*', element: <Guide role={role} /> }], {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
  return { router, interact: userEvent.setup() };
}

const helpButton = () => screen.getByRole('button', { name: 'How Shelf works' });

async function openGuide(role: Role | null, path?: string) {
  const page = renderGuide(role, path);
  await page.interact.click(helpButton());
  return { ...page, dialog: screen.getByRole('dialog', { name: 'How Shelf works' }) };
}

/** Each step as its heading and where its link goes, in reading order. */
const steps = (list: HTMLElement) =>
  within(list)
    .getAllByRole('listitem')
    .map((step) => [
      within(step).getByRole('heading').textContent,
      within(step).getByRole('link').getAttribute('href'),
    ]);

const readerSteps = [
  ['Find a book', '/library'],
  ['Add it to My books', '/my-books'],
  ['Group books in Collections', '/my-books'],
  ['Rate, review and reply', '/library'],
];

it('stays closed until asked, then moves focus in and back out again', async () => {
  const { interact } = renderGuide('USER');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  await interact.click(helpButton());
  const closeButton = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
  expect(closeButton).toHaveFocus();

  await interact.click(closeButton);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(helpButton()).toHaveFocus();
});

it('closes with Escape and returns focus', async () => {
  const { interact } = await openGuide(null);
  await interact.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(helpButton()).toHaveFocus();
});

it('closes on a click outside, but not on a click inside', async () => {
  const { interact, dialog } = await openGuide(null);
  await interact.click(within(dialog).getByText('Find a book'));
  expect(dialog).toBeInTheDocument();
  // A click on the backdrop reaches the dialog element itself.
  await interact.click(dialog);
  expect(dialog).not.toBeInTheDocument();
});

it('shows a guest how to start', async () => {
  const { dialog } = await openGuide(null);
  expect(steps(within(dialog).getByRole('list'))).toEqual([
    ['Find a book', '/library'],
    ['Keep track of your books', '/register'],
    ['Suggest a missing book', '/books/new'],
  ]);
});

it('shows a reader their own steps and nothing for other roles', async () => {
  const { dialog } = await openGuide('USER');
  expect(steps(within(dialog).getByRole('list'))).toEqual([
    ...readerSteps,
    ['Suggest a missing book', '/books/new'],
  ]);
  expect(within(dialog).getByText(/My suggestions/)).toBeVisible();
  expect(within(dialog).queryByRole('heading', { name: /^As an? / })).not.toBeInTheDocument();
});

it.each<[Role, string, string[][]]>([
  ['VOLUNTEER', 'As a volunteer', [['Check readers’ suggestions', '/review-queue']]],
  [
    'ADMIN',
    'As an admin',
    [
      ['Check readers’ suggestions', '/review-queue'],
      ['Choose volunteers', '/people'],
    ],
  ],
])('adds the extra steps for %s under their own heading', async (role, heading, extra) => {
  const { dialog } = await openGuide(role);
  const [shared, own] = within(dialog).getAllByRole('list');
  // Their books are published at once, so they are not told to follow a suggestion.
  expect(steps(shared!)).toEqual([...readerSteps, ['Add a missing book', '/books/new']]);
  expect(within(dialog).queryByText(/My suggestions/)).not.toBeInTheDocument();
  expect(within(dialog).getByRole('heading', { name: heading })).toBeVisible();
  expect(steps(own!)).toEqual(extra);
});

it('follows a link and closes', async () => {
  const { interact, router } = await openGuide('ADMIN');
  await interact.click(screen.getByRole('link', { name: 'Open People' }));
  expect(router.state.location.pathname).toBe('/people');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(helpButton()).toHaveFocus();
});

it('remembers where a guest was when they go to create an account', async () => {
  const { interact, router } = await openGuide(null, '/library?genres=fantasy');
  await interact.click(screen.getByRole('link', { name: 'Create an account' }));
  expect(router.state.location.pathname).toBe('/register');
  expect(router.state.location.state).toEqual({ returnTo: '/library?genres=fantasy' });
});
