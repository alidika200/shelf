import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { expect, test, type Page } from '@playwright/test';
import { LIMITS } from '@book-library/shared';

test('a guest can follow a recommendation to related books and back home', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const picks = page.getByRole('region', { name: 'Discover something new' });
  const recent = page.getByRole('region', { name: 'Recently added' });
  await expect(picks.getByRole('link').first()).toBeVisible();
  await expect(recent.getByRole('listitem').first()).toBeVisible();
  const links = await page
    .locator('a.book-card')
    .evaluateAll((cards) => cards.map((card) => card.getAttribute('href')));
  expect(new Set(links).size).toBe(links.length);
  await picks.getByRole('link').first().click();
  const related = page.getByRole('region', { name: 'You might also like' });
  const next = related.getByRole('link').first();
  await expect(next).toBeVisible();
  const nextTitle = await next.getByRole('heading').innerText();
  await next.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(nextTitle);
  await page.getByRole('link', { name: 'Back to home' }).click();
  await expect(picks).toBeVisible();
});

test('a guest can page through the catalog and filter on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Browse by genre' })).toBeVisible();
  await page.getByRole('link', { name: 'Explore the library' }).click();
  await expect(page).toHaveURL(/\/library$/);
  const books = page.getByRole('listitem');
  await expect(books).toHaveCount(LIMITS.pageSize.default);
  // Nearing the end of the list loads the next page without a click.
  await books.last().scrollIntoViewIfNeeded();
  await expect(books).toHaveCount(2 * LIMITS.pageSize.default);

  await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByLabel('Fantasy', { exact: true }).check();
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/genres=fantasy/);
  // The address bar can change before React commits the filtered catalog.
  const activeGenre = page.getByRole('button', { name: 'Remove Fantasy' });
  await expect(activeGenre).toBeVisible();
  await expect(page.getByRole('list')).toHaveAttribute('aria-busy', 'false');
  await books.first().getByRole('link').click();
  await expect(page.getByRole('link', { name: 'Fantasy', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit book' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to library' }).click();
  await expect(activeGenre).toBeVisible();
});

async function exerciseReviewThread(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Write a review').click();
  await page.getByRole('radio', { name: '4 stars' }).check();
  await page.getByRole('textbox', { name: /Your review/ }).fill('An excellent voyage.');
  await button('Post review').click();
  await expect(page.getByText('An excellent voyage.')).toBeVisible();
  await button('Reply').click();
  await button('Post reply').click();
  await expect(page.getByText('Write a reply first')).toBeVisible();
  await page.getByRole('textbox', { name: /Reply to/ }).fill('Especially the ending.');
  await button('Post reply').click();
  await expect(page.getByText('Especially the ending.')).toBeVisible();
  await button('Edit your review').click();
  await expect(page.getByRole('radio', { name: '4 stars' })).toBeChecked();
  await page.getByRole('radio', { name: '5 stars' }).check();
  await button('Save review').click();
  await expect(page.getByRole('img', { name: '5 out of 5 stars' })).toBeVisible();
  await expect(page.getByText('Especially the ending.')).toBeVisible();
  const dialog = page.getByRole('dialog');
  await button('Delete reply').click();
  await dialog.getByRole('button', { name: 'Delete reply' }).click();
  await expect(page.getByText('Especially the ending.')).toHaveCount(0);
  await button('Delete review').click();
  await dialog.getByRole('button', { name: 'Delete review' }).click();
  await expect(page.getByRole('link', { name: 'No reviews yet', exact: true })).toBeVisible();
}

function credentials(account: 'DEMO' | 'VOLUNTEER' | 'ADMIN') {
  const password = env[`SEED_${account}_PASSWORD`];
  if (!password) throw new Error(`Set SEED_${account}_PASSWORD for the local test account.`);
  return {
    email: env[`SEED_${account}_EMAIL`] ?? `${account.toLowerCase()}@example.com`,
    password,
  };
}

async function signIn(page: Page, account: Parameters<typeof credentials>[0]) {
  const { email, password } = credentials(account);
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
}

test('an administrator can find someone and cancel a proposed role change', async ({ page }) => {
  const demo = credentials('DEMO');
  await signIn(page, 'ADMIN');
  await page.getByRole('link', { name: 'People', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search by name or email' }).fill(demo.email);
  await expect(page.getByRole('status')).toHaveText('1 person');
  const role = page.getByRole('combobox', { name: /Role for/ });
  await expect(role).toHaveValue('USER');
  await role.selectOption('VOLUNTEER');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(role).toHaveValue('USER');
  await signOut(page);
});

test('a reader corrects a suggestion, a volunteer approves it and an admin manages it', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(100_000);
  credentials('VOLUNTEER');
  credentials('ADMIN');
  const title = 'Field Notes ' + randomUUID().slice(0, 8);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const link = (name: string) => page.getByRole('link', { name, exact: true });

  await signIn(page, 'DEMO');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(link('People')).toHaveCount(0);
  await link('Suggest a book').click();
  await page.getByLabel('Title', { exact: true }).fill('Moby Dick');
  const matches = page.getByRole('region', { name: 'Is it one of these?' });
  await expect(matches.getByRole('link', { name: /Moby Dick/ })).toBeVisible();
  await expect(
    matches.getByRole('combobox', { name: 'Reading shelf for Moby Dick', exact: true }),
  ).toBeVisible();
  await page.getByLabel('Title', { exact: true }).fill(title);
  await expect(matches).toHaveCount(0);
  const authors = page.getByRole('combobox', { name: 'Authors' });
  await authors.fill('Herman Melville');
  await authors.press('Enter');
  await page.getByLabel('Fantasy', { exact: true }).check();

  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/books') && r.request().method() === 'POST',
  );
  await button('Suggest a book').click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  const moderator = await browser.newPage({ baseURL });
  let deleted = false;
  try {
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByText('Submitted for review')).toBeVisible();
    await expect(button('Write a review')).toHaveCount(0);
    expect((await request.get('/api/books/' + id)).status()).toBe(404);
    await link('View my books').click();
    await expect(page.getByRole('listitem').filter({ hasText: title })).toContainText(
      'Pending review',
    );

    await signIn(moderator, 'VOLUNTEER');
    await moderator.getByRole('link', { name: 'Review queue' }).click();
    const suggestion = moderator.getByRole('listitem').filter({ hasText: title });
    await suggestion.getByRole('button', { name: 'Reject', exact: true }).click();
    await moderator
      .getByLabel(/Feedback for the reader/)
      .fill('Please include the publication year.');
    await moderator.getByRole('button', { name: 'Reject book' }).click();
    await expect(suggestion).toHaveCount(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: title }).click();
    await expect(page.getByText('Please include the publication year.')).toBeVisible();
    await link('Edit and resubmit').click();
    await page.getByLabel(/Publication year/).fill('1851');
    await button('Resubmit for review').click();
    await expect(page.getByText('Submitted for review')).toBeVisible();

    await moderator.reload({ waitUntil: 'domcontentloaded' });
    await expect(suggestion).toContainText('1851');
    await suggestion.getByRole('button', { name: 'Approve' }).click();
    await expect(suggestion).toHaveCount(0);
    expect((await request.get('/api/books/' + id)).status()).toBe(200);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(button('Write a review')).toBeVisible();
    await expect(link('Edit book')).toHaveCount(0);
    await expect(button('Delete')).toHaveCount(0);
    await test.step('move a book between private shelves and take it off', async () => {
      const shelf = page.getByRole('combobox', { name: `Reading shelf for ${title}` });
      const counts = await (await page.request.get('/api/shelves')).json();
      await shelf.selectOption('WANT_TO_READ');
      await expect(shelf).toBeEnabled();
      await link('My shelves').click();
      const tabs = page.getByRole('navigation', { name: 'Reading shelves' });
      const planned = tabs.getByRole('link', { name: /Want to read/ });
      await expect(planned).toContainText(String(counts.wantToRead + 1));
      await planned.click();
      await expect(shelf).toHaveValue('WANT_TO_READ');
      await shelf.selectOption('READING');
      await expect(shelf).toHaveCount(0);
      await tabs.getByRole('link', { name: /Reading/ }).click();
      await expect(shelf).toHaveValue('READING');
      await page.getByRole('heading', { name: title, exact: true }).click();
      await shelf.selectOption('READ');
      await expect(shelf).toBeEnabled();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(shelf).toHaveValue('READ');
      await shelf.selectOption('');
      await expect(shelf).toBeEnabled();
      await expect(shelf).toHaveValue('');
      expect(await (await page.request.get('/api/shelves')).json()).toEqual(counts);
    });
    await test.step('review, reply, revise and remove the thread', () =>
      exerciseReviewThread(page));
    const favourite = button(`Favourite ${title}`);
    await favourite.click();
    await expect(favourite).toHaveAttribute('aria-pressed', 'true');
    await link('Favourites').click();
    await expect(favourite).toHaveAttribute('aria-pressed', 'true');
    await favourite.click();
    await expect(favourite).toHaveCount(0);
    await link('Library').click();
    await page.getByRole('searchbox').fill(title);
    await expect(page.getByRole('heading', { name: /Search results/ })).toBeVisible();
    await page.getByRole('heading', { name: title }).click();
    await signOut(moderator);
    await signIn(moderator, 'ADMIN');
    await moderator.goto('/books/' + id, { waitUntil: 'domcontentloaded' });
    await moderator.getByRole('link', { name: 'Edit book' }).click();
    const revision = title + ' revised';
    await moderator.getByLabel('Title', { exact: true }).fill(revision);
    await moderator.getByRole('button', { name: 'Save changes' }).click();
    await expect(moderator.getByRole('heading', { name: revision })).toBeVisible();
    await moderator.getByRole('button', { name: 'Delete', exact: true }).click();
    await moderator.getByRole('button', { name: 'Delete book' }).click();
    await expect(moderator.getByRole('searchbox')).toBeVisible();
    expect((await moderator.request.get('/api/books/' + id)).status()).toBe(404);
    deleted = true;
    await signOut(moderator);
    await signOut(page);
  } finally {
    await moderator.close();
    // A reader loses delete permission on approval. Only clean up the book this test created.
    if (!deleted) {
      const login = await request.post('/api/auth/login', { data: credentials('ADMIN') });
      if (login.ok()) {
        await request.delete('/api/books/' + id);
        await request.post('/api/auth/logout');
      }
    }
  }
});
