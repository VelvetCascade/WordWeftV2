import { expect, test } from '@playwright/test';

test('Manage Chapters finds displayed chapter numbers without changing their order', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const bookId = 'manage-search-story';
  const author = { id: 'manage-writer', name: 'Fixture Writer' };
  const chapters = [
    { id: 'first', title: 'The beginning', status: 'published' },
    { id: 'second', title: '  ', status: 'draft', publicationPositionLocked: true },
    { id: 'third', title: 'The return', status: 'draft' },
    ...Array.from({ length: 9 }, (_, index) => ({ id: `later-${index}`, title: `Later draft ${index + 4}`, status: 'draft' })),
  ];
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'manage-search-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: author.id, username: author.name, hasSeenWritingDemo: true, library: [], following: [],
      writtenBooks: [{ id: bookId, title: 'A test manuscript', author, genres: [], tags: [],
        publicationStatus: 'published', chapters: chapters.map(chapter => ({ ...chapter, wordCount: 180, viewCount: 0, likesCount: 0, commentCount: 0 })) }],
    } });
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  await page.goto('/write/book/' + bookId + '/manage');
  const search = page.getByRole('searchbox', { name: 'Search chapters' });
  const filter = page.getByRole('combobox', { name: 'Chapter status' });
  const cards = page.locator('.ww-manage-chapter-card');
  await expect(cards).toHaveCount(12);
  await filter.selectOption('draft');
  await search.fill('  CHAPTER 2  ');
  await expect(cards).toHaveCount(1);
  await expect(cards.getByRole('heading', { name: 'Chapter 2' })).toBeVisible();
  await cards.getByLabel('Actions for Chapter 2').click();
  await expect(cards.getByRole('button', { name: 'Move down' })).toHaveCount(0);
  await search.fill('chapter 3');
  await expect(cards.getByRole('heading', { name: 'The return' })).toBeVisible();
  await cards.getByLabel('Actions for The return').click();
  await expect(cards.getByRole('button', { name: 'Move up' })).toBeDisabled();
  await filter.selectOption('published');
  await expect(page.getByText('No chapters match.')).toBeVisible();
  await page.getByRole('button', { name: 'Show all chapters' }).click();
  await expect(cards).toHaveCount(12);
  await expect(search).toHaveValue('');
  await expect(filter).toHaveValue('all');
  await search.fill('chapter 1');
  await expect(cards).toHaveCount(1);
  await expect(cards.getByRole('heading', { name: 'The beginning' })).toBeVisible();
  await search.fill('chapter 12');
  await expect(cards.getByRole('heading', { name: 'Later draft 12' })).toBeVisible();
  await filter.selectOption('draft');
  await cards.getByRole('link', { name: 'Later draft 12' }).click();
  await expect(page).toHaveURL('/write/book/' + bookId + '/chapter/later-8/edit');
  await page.goBack();
  await expect(page).toHaveURL('/write/book/' + bookId + '/manage');
  await expect(search).toHaveValue('chapter 12', { timeout: 2500 });
  await expect(filter).toHaveValue('draft');
  await expect(cards).toHaveCount(1);
  await expect(cards.getByRole('heading', { name: 'Later draft 12' })).toBeVisible();
});
