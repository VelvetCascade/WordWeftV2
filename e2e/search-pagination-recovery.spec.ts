import { expect, test } from '@playwright/test';

test('a failed next page keeps loaded books and retries the same page', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    localStorage.setItem('theme', 'light');
  });
  const bookPages: number[] = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('.ts')) return route.continue();
    if (url.pathname !== '/api/search') return route.fulfill({ json: [] });
    const pageNumber = Number(url.searchParams.get('page'));
    if (url.searchParams.get('type') === 'books') {
      bookPages.push(pageNumber);
      if (pageNumber === 1 && bookPages.filter(n => n === 1).length === 1) {
        return route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } });
      }
    }
    const result = (index: number) => ({
      id: 'example-' + index,
      title: ['The First Classic', 'The Next Classic', 'The Final Classic'][index],
      coverUrl: '', genres: [], rating: 0, score: 1,
    });
    const items = pageNumber === 1 ? [result(0), result(1)] : [result(pageNumber)];
    return route.fulfill({ json: { books: { items, total: 3, totalPages: 3, page: pageNumber } } });
  });

  await page.goto('/search?q=classic');
  await page.getByRole('button', { name: /^Books/ }).click();
  const first = page.getByRole('button', { name: 'Open The First Classic' });
  await expect(first).toBeVisible();
  await page.getByRole('button', { name: 'Load More Results' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not load more results');
  await expect(first).toBeVisible();
  await page.getByRole('button', { name: 'Retry loading more' }).click();
  await expect(page.getByRole('button', { name: 'Open The Next Classic' })).toBeVisible();
  await expect(first).toBeVisible();
  await expect(page.locator('.search-book-card')).toHaveCount(2);
  await page.getByRole('button', { name: /^Books/ }).click();
  await page.getByRole('button', { name: 'Load More Results' }).click();
  await expect(page.getByRole('button', { name: 'Open The Final Classic' })).toBeVisible();
  await expect(page.locator('.search-book-card')).toHaveCount(3);
  expect(bookPages).toEqual([0, 1, 1, 2]);
  if (process.env.WORDWEFT_SEARCH_SCREENSHOT) {
    await page.screenshot({ path: process.env.WORDWEFT_SEARCH_SCREENSHOT });
  }
});

test('returning from a story keeps earlier search results if a later page fails to restore', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  let failRestore = false;
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
    const pageNumber = Number(url.searchParams.get('page'));
    if (url.pathname === '/api/books/restored-1') return route.fulfill({ json: {
      id: 'restored-1', title: 'The Second Result', summary: 'A search restoration fixture.', coverUrl: '',
      author: { id: 'test-writer', name: 'Test Writer', avatarUrl: '' }, genres: [], tags: [], chapters: [],
      publicationStatus: 'published', readingStatus: 'Ongoing', ageRating: 'ALL_AGES',
      rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0,
    } });
    if (url.pathname !== '/api/search') return route.fulfill({ json: [] });
    if (pageNumber === 1 && failRestore) return route.fulfill({ status: 503, json: {} });
    const result = (index: number) => ({
      id: 'restored-' + index, title: index === 0 ? 'The First Result' : 'The Second Result',
      coverUrl: '', genres: [], rating: 0, score: 1,
    });
    const items = pageNumber === 1 ? [result(0), result(1)] : [result(0)];
    return route.fulfill({ json: { books: { items, total: 2, totalPages: 2, page: pageNumber } } });
  });

  await page.goto('/search?q=classics');
  await page.getByRole('button', { name: /^Books/ }).click();
  const first = page.getByRole('button', { name: 'Open The First Result' });
  const second = page.getByRole('button', { name: 'Open The Second Result' });
  await expect(first).toBeVisible();
  await page.getByRole('button', { name: 'Load More Results' }).click();
  await expect(second).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.history.state?.wordWeftSearch?.page)).toBe(1);
  await second.click();
  await expect(page).toHaveURL('/book/restored-1');
  failRestore = true;
  await page.goBack();
  await expect(page).toHaveURL('/search?q=classics');
  await expect(page.getByRole('alert')).toContainText('Could not load more results');
  await expect(first).toBeVisible();
  await expect(page.getByRole('button', { name: /^Books/ })).toHaveAttribute('aria-pressed', 'true');
  failRestore = false;
  await page.getByRole('button', { name: 'Retry loading more' }).click();
  await expect(second).toBeVisible();
  await expect(first).toBeVisible();
});

test('a failed search tab does not show counts from the previous tab', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let bookAttempts = 0;
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
    if (url.pathname !== '/api/search') return route.fulfill({ json: [] });
    const booksTab = url.searchParams.get('type') === 'books';
    if (booksTab && ++bookAttempts === 1) {
      await gate;
      return route.fulfill({ status: 503, json: { message: 'Temporary search failure' } });
    }
    return route.fulfill({ json: { books: { items: [{
      id: booksTab ? 'a-current-mystery' : 'a-mystery-story', title: booksTab ? 'A New Mystery' : 'An Old Mystery',
      coverUrl: '', genres: [], rating: 0, score: 1,
    }], total: booksTab ? 1 : 12, totalPages: 1, page: 0 } } });
  });
  try {
    await page.goto('/search?q=mystery');
    await expect(page.getByRole('button', { name: 'Open An Old Mystery' })).toBeVisible();
    const counts = page.locator('.search-results-tab-count');
    await expect(counts.first()).toHaveText('12');
    await page.getByRole('button', { name: /^Books/ }).click();
    await expect(page.getByText('Searching for "mystery"...')).toBeVisible();
    await expect(counts).toHaveCount(0);
    release();
    const error = page.getByRole('alert').filter({ hasText: 'Search could not be loaded' });
    await expect(error).toBeVisible();
    await expect(counts).toHaveCount(0);
    await error.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('button', { name: 'Open A New Mystery' })).toBeVisible();
    await expect(counts.first()).toHaveText('1');
  } finally {
    release();
  }
});

test('submitting the same search again can recover from a first-page failure', async ({ page }) => {
  let attempts = 0;
  let healthy = false;
  await page.addInitScript(() => {
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
    if (url.pathname !== '/api/search') return route.fulfill({ json: [] });
    expect(url.searchParams.get('q')).toBe('lighthouse');
    attempts++;
    if (!healthy) return route.fulfill({ status: 503, json: { message: 'Search unavailable' } });
    return route.fulfill({ json: { books: { items: [{ id: 'lighthouse-match', title: 'The Lighthouse', coverUrl: '',
      genres: [], rating: 0, score: 1 }], total: 1, totalPages: 1, page: 0 } } });
  });

  await page.goto('/search?q=lighthouse');
  await expect(page.getByRole('alert')).toContainText('Search could not be loaded');
  const beforeRetry = attempts;
  healthy = true;
  await page.getByRole('searchbox', { name: 'Search books and users' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Open The Lighthouse' })).toBeVisible({ timeout: 2500 });
  await expect(page).toHaveURL('/search?q=lighthouse');
  expect(attempts).toBeGreaterThan(beforeRetry);
});
