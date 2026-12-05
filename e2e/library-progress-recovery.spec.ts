import { expect, test } from '@playwright/test';

for (const manuallyPickTab of [false, true]) {
  test(`library progress retry ${manuallyPickTab ? 'respects an explicit tab' : 'picks the right initial tab'}`, async ({ page }) => {
    const book = { id: 'saved-fixture', title: 'A saved story', coverUrl: '', summary: 'Saved for later.',
      author: { id: 'fixture-writer', name: 'Test Writer', avatarUrl: '' }, genres: [], readingStatus: 'Ongoing',
      ageRating: 'ALL_AGES', addedDate: '2026-12-01T08:00:00Z', chapters: [
        { id: 'first-chapter', title: 'The first chapter', status: 'published' },
      ],
    };
    let requests = 0;
    let failProgress = true;
    let release!: () => void;
    const responseGate = new Promise<void>(resolve => { release = resolve; });
    await page.addInitScript(() => {
      localStorage.setItem('wordweft_jwt', 'library-progress-fixture-token');
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/users/me') return route.fulfill({ json: {
        id: 'fixture-reader', username: 'Test Reader', avatarUrl: '',
        library: [{ id: 'all', name: 'All books', books: [book] }],
        writtenBooks: [], following: [], hasSeenWritingDemo: true,
      } });
      if (path === '/api/reading/progress') {
        requests++;
        if (failProgress) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
        if (manuallyPickTab) await responseGate;
        return route.fulfill({ json: {} });
      }
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });
    try {
      await page.goto('/library');
      const alert = page.getByRole('alert').filter({ hasText: 'Your reading progress could not be loaded.' });
      await expect(alert).toBeVisible();
      failProgress = false;
      await alert.getByRole('button', { name: 'Retry' }).click();
      const tabs = page.getByRole('navigation', { name: 'Reading status' });
      if (manuallyPickTab) await tabs.getByRole('button', { name: /^All stories/ }).click();
      release();
      await expect(page.getByRole('heading', { name: 'A saved story' })).toBeVisible();
      await expect(tabs.getByRole('button', { name: manuallyPickTab ? /^All stories/ : /^Saved/ })).toHaveAttribute('aria-pressed', 'true');
      expect(requests).toBeGreaterThan(1);
    } finally {
      release();
    }
  });
}

test('a saved story with no released chapters opens its details instead of doing nothing', async ({ page }) => {
  const book = { id: 'not-released-yet', title: 'Coming to the shelf', coverUrl: '', summary: 'A forthcoming story.',
    author: { id: 'fixture-writer', name: 'Test Writer' }, genres: [], tags: [], publicationStatus: 'published',
    readingStatus: 'Ongoing', ageRating: 'ALL_AGES', chapters: [], rating: 0, reviewsCount: 0,
    viewCount: 0, likesCount: 0, commentCount: 0 };
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'library-unreleased-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: 'fixture-reader', username: 'Test Reader', avatarUrl: '',
      library: [{ id: 'all', name: 'All books', books: [book] }], writtenBooks: [], following: [],
      hasSeenWritingDemo: true,
    } });
    if (path === '/api/reading/progress') return route.fulfill({ json: {} });
    if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  await page.goto('/library');
  const card = page.locator('.ww-library-book-v2').filter({ hasText: book.title });
  await expect(card.getByRole('button', { name: /^Start reading/ })).toHaveCount(0);
  await card.getByRole('button', { name: 'Story details: ' + book.title }).last().click();
  await expect(page).toHaveURL('/book/' + book.id);
  await expect(page.getByRole('heading', { name: book.title, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chapters coming soon' })).toBeDisabled();
});
