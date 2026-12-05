import { expect, test } from '@playwright/test';

test('returning from a story restores the library shelf, search, view and sort', async ({ page }) => {
  const story = { id: 'return-book', title: 'The river story', author: { id: 'writer', name: 'Writer' },
    coverUrl: '', summary: 'A story without released chapters yet.', genres: [], tags: [], chapters: [],
    publicationStatus: 'published', ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0 };
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'library-return-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: 'fixture-reader', username: 'Reader', library: [{ id: 'all', name: 'All books', books: [story] },
        { id: 'custom-shelf', name: 'Rivers', visibility: 'PRIVATE', books: [story] }], writtenBooks: [], following: [], hasSeenWritingDemo: true,
    } });
    if (path === '/api/reading/progress') return route.fulfill({ json: {} });
    if (path === '/api/books/' + story.id) return route.fulfill({ json: story });
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/library');
  const filters = page.getByRole('navigation', { name: 'Reading status' });
  const all = filters.getByRole('button', { name: /^All stories/ });
  const search = page.getByRole('textbox', { name: 'Search your library' });
  const shelf = page.locator('.ww-library-shelf-select select');
  const sort = page.getByRole('combobox', { name: 'Sort' });
  await all.click();
  await shelf.selectOption('custom-shelf');
  await sort.selectOption('title');
  await search.fill('river');
  await page.getByRole('button', { name: 'Story details: ' + story.title }).last().click();
  await expect(page).toHaveURL('/book/' + story.id);
  await page.goBack();
  await expect(page).toHaveURL('/library');
  await expect(search).toHaveValue('river');
  await expect(shelf).toHaveValue('custom-shelf');
  await expect(sort).toHaveValue('title');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
});
