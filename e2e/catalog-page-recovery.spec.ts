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

for (const width of [390, 1280]) {
  test(`catalog genre filters can recover without reloading stories at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.addInitScript(() => {
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    let taxonomyRequests = 0;
    let storyRequests = 0;
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
      if (url.pathname === '/api/books/genres') {
        if (++taxonomyRequests === 1) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
        return route.fulfill({ json: ['Adventure', 'Mystery'] });
      }
      if (url.pathname === '/api/books') {
        storyRequests++;
        return route.fulfill({ json: { content: [book(0)], page: 0, hasMore: false, totalElements: 1 } });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto('/category');
    const result = page.getByRole('heading', { name: 'First tale on the shelf' });
    await expect(result).toBeVisible();
    const isMobile = width === 390;
    if (isMobile) await page.getByRole('button', { name: 'Filters', exact: true }).click();
    const filters = isMobile ? page.getByRole('dialog', { name: 'Filters' }) : page.getByRole('complementary', { name: 'Story filters' });
    const retry = filters.getByRole('button', { name: 'Retry genres', exact: true });
    await expect(retry).toBeVisible({ timeout: 2500 });
    await expect(filters.getByText('No genres match.')).toHaveCount(0);
    await retry.click();
    await expect(filters.getByRole(isMobile ? 'button' : 'radio', { name: 'Mystery', exact: true })).toBeVisible();
    await expect(retry).toHaveCount(0);
    await expect(result).toBeVisible();
    expect(storyRequests).toBe(1);
    expect(taxonomyRequests).toBe(2);
  });
}

test('a failed catalog filter cannot show old counts or start on the next page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.addInitScript(() => {
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  const filteredPages: number[] = [];
  let available = false;
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
    if (url.pathname === '/api/books/genres') return route.fulfill({ json: ['Mystery'] });
    if (url.pathname === '/api/books') {
      const index = Number(url.searchParams.get('page'));
      if (url.searchParams.get('genre') === 'Mystery') {
        filteredPages.push(index);
        if (!available) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
        return route.fulfill({ json: { content: [{ ...book(100), title: 'One mystery', genres: ['Mystery'] }], page: index, hasMore: false, totalElements: 1 } });
      }
      return route.fulfill({ json: { content: Array.from({ length: 20 }, (_, i) => book(i)),
        page: index, hasMore: index === 0, totalElements: 99 } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto('/category');
  await expect(page.getByRole('heading', { name: 'First tale on the shelf' })).toBeVisible();
  await page.getByRole('radio', { name: 'Mystery', exact: true }).check();
  const error = page.getByRole('alert').filter({ hasText: 'The library couldn’t be loaded.' });
  await expect(error).toBeVisible();
  await expect(page.locator('.ww-catalog-summary')).toContainText('Results unavailable', { timeout: 2500 });
  await expect(page.getByText('99 stories', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Load more stories' })).toHaveCount(0);
  expect(filteredPages).toEqual([0]);

  available = true;
  await error.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'One mystery' })).toBeVisible();
  await expect(page.locator('.ww-catalog-summary')).toContainText('1 story · Mystery');
  expect(filteredPages).toEqual([0, 0]);
});
