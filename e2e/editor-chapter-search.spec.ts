import { expect, test } from '@playwright/test';

const bookId = 'editor-chapter-search-fixture';
const author = { id: 'fixture-writer', name: 'Test Writer', avatarUrl: '', bio: '' };
const chapters = [
  { id: 'first-chapter', title: 'The beginning', status: 'draft', content: '<p>The journey starts.</p>' },
  { id: 'second-chapter', title: '', status: 'draft', content: '<p>Untitled material.</p>' },
];
const book = { id: bookId, title: 'A test manuscript', author, coverUrl: '', genres: [], tags: [],
  publicationStatus: 'draft', ageRating: 'ALL_AGES', chapters };

for (const width of [390, 1440]) {
  test(`manuscript search finds untitled chapters by number at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem('wordweft_jwt', 'editor-search-fixture-token');
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/users/me') return route.fulfill({ json: {
        id: author.id, username: author.name, avatarUrl: '', library: [], writtenBooks: [book],
        following: [], hasSeenWritingDemo: true,
      } });
      if (path.endsWith('/edit-session')) return route.fulfill({ json: { ...chapters[0], editRevision: 0 } });
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });

    await page.goto('/write/book/' + bookId + '/chapter/first-chapter/edit');
    await expect(page.locator('.rte-content')).toBeVisible();
    if (width < 760) {
      await page.getByRole('navigation', { name: 'Writing tools' }).getByRole('button', { name: 'Chapters' }).click();
    }

    const panel = width < 760 ? page.getByRole('dialog', { name: 'Chapter navigation' }) : page.locator('.ww-editor-chapter-rail');
    const input = panel.getByRole('searchbox', { name: 'Search manuscript chapters' });
    const chaptersMenu = panel.getByRole('navigation', { name: 'Chapters', exact: true });
    await input.fill('  CHAPTER 2  ');
    await expect(chaptersMenu.getByRole('button', { name: /Chapter 2.*Private draft/ })).toBeVisible();
    await expect(panel.getByText('No matching chapters.')).toBeHidden();
    await expect(chaptersMenu.getByRole('button', { name: /The beginning/ })).toBeHidden();
    await input.fill('chapter 1');
    await expect(chaptersMenu.getByRole('button', { name: /The beginning/ })).toBeVisible();
    await expect(chaptersMenu.getByRole('button', { name: /Chapter 2.*Private draft/ })).toBeHidden();
    await input.fill('not in the manuscript');
    await expect(panel.getByText('No matching chapters.')).toBeVisible();
    await expect(chaptersMenu.getByRole('button')).toHaveCount(0);
    await input.clear();
    await expect(chaptersMenu.getByRole('button')).toHaveCount(2);
  });
}
