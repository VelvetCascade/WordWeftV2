import { expect, test } from '@playwright/test';

const book = (index: number) => ({
  id: 'catalog-retry-' + index, title: index === 0 ? 'First tale on the shelf' : index === 20 ? 'The next tale' : 'A tale ' + index,
  author: { id: 'fixture-author', name: 'Test Writer', avatarUrl: '' }, coverUrl: '', description: '', summary: '',
  genres: ['Adventure'], tags: [], publicationStatus: 'published', readingStatus: 'Ongoing',
  ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0, chapters: [],
});

test('a catalog page failure keeps loaded books and waits for manual retry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.addInitScript(() => {
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });

  const pages: number[] = [];
  let allowNext = false;
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
    if (url.pathname !== '/api/books') return route.fulfill({ json: [] });
    const index = Number(url.searchParams.get('page'));
    pages.push(index);
    if (index === 1 && !allowNext) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
    return route.fulfill({ json: { content: index === 0 ? Array.from({ length: 20 }, (_, i) => book(i)) : [book(20)],
      page: index, hasMore: index === 0, totalElements: 21 } });
  });

  await page.goto('/category');
  const first = page.getByRole('heading', { name: 'First tale on the shelf' });
  await expect(first).toBeVisible();
  await page.getByRole('button', { name: 'Load more stories' }).scrollIntoViewIfNeeded();
  await expect.poll(() => pages.includes(1)).toBe(true);
  const alert = page.getByRole('alert').filter({ hasText: 'Could not load more stories.' });
  await expect(alert).toBeVisible({ timeout: 5000 });
  await expect(first).toBeVisible();
  await expect(page.locator('.ww-catalog-grid .ww-book-card')).toHaveCount(20);
  // Keeping the sentinel on screen after a failure must not trigger another automatic request.
  const automaticRetry = await page.waitForRequest(req => {
    const url = new URL(req.url());
    return url.pathname === '/api/books' && url.searchParams.get('page') === '1';
  }, { timeout: 350 }).then(() => true, () => false);
  expect(automaticRetry).toBe(false);
  expect(pages.filter(index => index === 1)).toHaveLength(1);

  allowNext = true;
  await page.getByRole('button', { name: 'Retry loading more' }).click();
  await expect(page.getByRole('heading', { name: 'The next tale' })).toBeVisible();
  await expect(first).toBeVisible();
  await expect(alert).toBeHidden();
  await expect(page.locator('.ww-catalog-grid .ww-book-card')).toHaveCount(21);
  expect(pages.filter(index => index === 1)).toHaveLength(2);
});


test('returning to the catalog keeps earlier pages if restoring a later page fails', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  let failRestore = false;
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
    if (url.pathname === '/api/books/catalog-retry-20') return route.fulfill({ json: book(20) });
    if (url.pathname !== '/api/books') return route.fulfill({ json: [] });
    const index = Number(url.searchParams.get('page'));
    if (index === 1 && failRestore) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
    return route.fulfill({ json: { content: index === 0 ? Array.from({ length: 20 }, (_, i) => book(i)) : [book(20)],
      page: index, hasMore: index === 0, totalElements: 21 } });
  });

  await page.goto('/category');
  await page.getByRole('button', { name: 'Load more stories' }).scrollIntoViewIfNeeded();
  await expect(page.locator('.ww-catalog-grid .ww-book-card')).toHaveCount(21);
  await page.getByRole('heading', { name: 'The next tale' }).click();
  await expect(page).toHaveURL('/book/catalog-retry-20');
  failRestore = true;
  await page.goBack();
  await expect(page).toHaveURL('/category');
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load more stories.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'First tale on the shelf' })).toBeVisible();
  await expect(page.locator('.ww-catalog-grid .ww-book-card')).toHaveCount(20);
  failRestore = false;
  await page.getByRole('button', { name: 'Retry loading more' }).click();
  await expect(page.getByRole('heading', { name: 'The next tale' })).toBeVisible();
});
