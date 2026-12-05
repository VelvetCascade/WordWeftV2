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
    return route.fulfill({ json: { books: { items: [{
      id: 'example-' + pageNumber,
      title: pageNumber === 0 ? 'The First Classic' : 'The Next Classic',
      coverUrl: '', genres: [], rating: 0, score: 1,
    }], total: 2, totalPages: 2, page: pageNumber } } });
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
  expect(bookPages).toEqual([0, 1, 1]);
  if (process.env.WORDWEFT_SEARCH_SCREENSHOT) {
    await page.screenshot({ path: process.env.WORDWEFT_SEARCH_SCREENSHOT });
  }
});
