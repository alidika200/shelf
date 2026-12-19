import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { expect, test, type Page } from '@playwright/test';
import { LIMITS } from '@book-library/shared';

test('a guest can page through the catalog and filter on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const books = page.getByRole('listitem');
  await expect(books).toHaveCount(LIMITS.pageSize.default);
  await page.getByRole('button', { name: 'Load more' }).click();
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
  await expect(page.getByText('No reviews yet')).toBeVisible();
}

test('a contributor can manage a book, its favourite and a review thread', async ({ page }) => {
  test.setTimeout(60_000);
  const password = env.SEED_DEMO_PASSWORD;
  if (!password) throw new Error('Set SEED_DEMO_PASSWORD to the local demo account password.');
  const title = 'Field Notes ' + randomUUID().slice(0, 8);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const link = (name: string) => page.getByRole('link', { name, exact: true });

  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email address').fill(env.SEED_DEMO_EMAIL ?? 'demo@example.com');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await button('Sign in').click();
  await expect(link('Add book')).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await link('Add book').click();
  await page.getByLabel('Title', { exact: true }).fill(title);
  const authors = page.getByRole('combobox', { name: 'Authors' });
  await authors.fill('Herman Melville');
  await authors.press('Enter');
  await page.getByLabel('Fantasy', { exact: true }).check();

  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/books') && r.request().method() === 'POST',
  );
  await button('Add book').click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  let deleted = false;
  try {
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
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
    await link('Edit book').click();
    const revision = title + ' revised';
    await page.getByLabel('Title', { exact: true }).fill(revision);
    await button('Save changes').click();
    await expect(page.getByRole('heading', { name: revision })).toBeVisible();
    await button('Delete').click();
    await button('Delete book').click();
    await expect(page.getByRole('heading', { name: 'No books found' })).toBeVisible();
    expect((await page.request.get('/api/books/' + id)).status()).toBe(404);
    deleted = true;
  } finally {
    // On failure, only clean up the record created by this test.
    if (!deleted) await page.request.delete('/api/books/' + id);
  }
  await button('Account menu').click();
  await button('Sign out').click();
  await expect(link('Sign in')).toBeVisible();
});
