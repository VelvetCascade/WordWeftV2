import { expect, test } from '@playwright/test';

test('quick search never shows an older query’s suggestions while the current query fails', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  let release!: () => void;
  const secondSearch = new Promise<void>(resolve => { release = resolve; });
  let requestedForest = false;
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
    if (url.pathname === '/api/books') return route.fulfill({ json: { content: [], hasMore: false, totalElements: 0 } });
    if (url.pathname === '/api/search/autocomplete') {
      if (url.searchParams.get('q') === 'Forest') {
        requestedForest = true;
        await secondSearch;
        return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
      }
      return route.fulfill({ json: {
        books: [{ id: 'old-suggestion', title: 'Tales by the river', coverUrl: '', genres: [], rating: 0, score: 1 }], authors: [],
      } });
    }
    if (url.pathname === '/api/search') return route.fulfill({ json: {} });
    return route.fulfill({ json: [] });
  });
  try {
    await page.goto('/category');
    await page.getByRole('button', { name: 'Search WordWeft' }).click();
    const dialog = page.getByRole('dialog', { name: 'Search WordWeft' });
    const input = dialog.getByRole('searchbox', { name: 'Search stories and people' });
    await input.fill('River');
    await expect(dialog.getByText('Tales by the river', { exact: true })).toBeVisible();
    await input.fill('Forest');
    await expect.poll(() => requestedForest).toBe(true);
    await expect(dialog.getByText('Tales by the river', { exact: true })).toBeHidden();
    release();
    await expect(dialog.getByRole('alert')).toContainText('Quick suggestions could not be loaded.');
    await expect(dialog.getByText('Tales by the river', { exact: true })).toBeHidden();
    await dialog.getByRole('button', { name: 'Search all fields' }).click();
    await expect(page).toHaveURL('/search?q=Forest');
    await expect(page.getByRole('searchbox', { name: 'Search books and users' })).toHaveValue('Forest');
  } finally {
    release();
  }
});
