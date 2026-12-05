import { expect, test } from '@playwright/test';

test('writers can change story status filters with the keyboard and search by title', async ({ page }) => {
  const writer = { id: 'writer', name: 'Fixture Writer' };
  const stories = [
    { id: 'first', title: 'The published chapter collection', publicationStatus: 'published' },
    { id: 'second', title: 'A river draft', publicationStatus: 'draft' },
  ].map(story => ({ ...story, author: writer, genres: [], tags: [], chapters: [], coverUrl: '',
    readingStatus: 'Ongoing', createdDate: '2026-12-01', lastUpdatedAt: '2026-12-01' }));
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'writer-story-filters-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: writer.id, username: writer.name, avatarUrl: '', library: [], following: [],
      writtenBooks: stories, hasSeenWritingDemo: true,
    } });
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/write?view=stories');
  const tabs = page.getByRole('tablist', { name: 'Story status' });
  const all = tabs.getByRole('tab', { name: /^All stories/ });
  const published = tabs.getByRole('tab', { name: /^Published/ });
  const drafts = tabs.getByRole('tab', { name: /^Drafts/ });
  await all.focus();
  await all.press('ArrowRight');
  await expect(published).toBeFocused();
  await expect(published).toHaveAttribute('aria-selected', 'true');
  await published.press('End');
  await expect(drafts).toBeFocused();
  await expect(drafts).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('The published chapter collection', { exact: true })).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search your stories' }).fill('  RIVER  ');
  await expect(page.getByText('A river draft', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'A river draft', exact: true }).click();
  await expect(page).toHaveURL('/write/book/second/manage');
  await page.goBack();
  await expect(page).toHaveURL('/write?view=stories');
  await expect(drafts).toHaveAttribute('aria-selected', 'true');
  const search = page.getByRole('searchbox', { name: 'Search your stories' });
  await expect(search).toHaveValue('  RIVER  ');
  await expect(page.getByText('The published chapter collection', { exact: true })).toHaveCount(0);
  await search.fill('a title that does not exist');
  await expect(page.getByRole('heading', { name: 'No matching stories.' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear story filters' }).click();
  await expect(search).toHaveValue('');
  await expect(all).toHaveAttribute('aria-selected', 'true');
  await expect(all).toBeFocused();
  await expect(page.getByText('The published chapter collection', { exact: true })).toBeVisible();
  await expect(page.getByText('A river draft', { exact: true })).toBeVisible();
});

for (const title of ['My scheduled chapter', '   ']) {
  test(title.trim() ? 'continue writing returns to a scheduled chapter the writer was editing' : 'continue writing names an untitled chapter by its number', async ({ page }) => {
    const writer = { id: 'writer', name: 'Fixture Writer' };
    const book = { id: 'scheduled-story', title: 'A scheduled story', author: writer, genres: [], tags: [],
      coverUrl: '', readingStatus: 'Ongoing', publicationStatus: 'published', chapters: [
        { id: 'opening', title: 'First public chapter', status: 'published', wordCount: 12 },
        { id: 'scheduled', title, status: 'scheduled', wordCount: 12 },
        { id: 'private', title: 'Another private draft', status: 'draft', wordCount: 12 },
      ] };
    await page.addInitScript(() => {
      localStorage.setItem('wordweft_jwt', 'writer-scheduled-resume-fixture');
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
      localStorage.setItem('ww:last-writing:writer', JSON.stringify({ bookId: 'scheduled-story', chapterId: 'scheduled' }));
    });
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/users/me') return route.fulfill({ json: {
        id: writer.id, username: writer.name, library: [], writtenBooks: [book], following: [], hasSeenWritingDemo: true,
      } });
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });
    await page.goto('/write');
    const resume = page.getByRole('region', { name: 'Continue your draft' });
    await expect(resume.getByRole('heading', { name: title.trim() || 'Chapter 2' })).toBeVisible();
    await expect(resume).toContainText('Private until its scheduled release');
    await expect(resume.getByRole('link', { name: 'Continue writing' })).toHaveAttribute('href', '/write/book/scheduled-story/chapter/scheduled/edit');
  });
}
