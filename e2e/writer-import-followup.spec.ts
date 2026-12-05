import { expect, test } from '@playwright/test';

test('a completed manuscript import does not wait for optional character suggestions', async ({ page }) => {
  const bookId = 'import-followup-story';
  const writer = { id: 'writer', name: 'Writer' };
  const chapter = { id: 'imported', title: 'An imported chapter', status: 'draft', wordCount: 11,
    viewCount: 0, likesCount: 0, commentCount: 0 };
  const user = (imported = false) => ({ id: writer.id, username: writer.name, library: [], following: [],
    hasSeenWritingDemo: true, writtenBooks: [{ id: bookId, title: 'An import fixture', author: writer,
      genres: [], tags: [], publicationStatus: 'draft', chapters: imported ? [chapter] : [] }] });
  let startedLookup = false;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'import-followup-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: user() });
    if (path.endsWith('/import/preflight')) return route.fulfill({ json: {
      chapters: [{ title: chapter.title, wordCount: 11 }], warnings: [],
    } });
    if (path.endsWith('/import')) return route.fulfill({ json: {
      user: user(true), result: { importedChapters: 1, totalChapters: 1, characterCandidates: ['Eliza'], importId: 'fixture-import' },
    } });
    if (path.includes('/characters')) {
      startedLookup = true;
      await gate;
      return route.fulfill({ json: [] });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });
  try {
    await page.goto('/write/book/' + bookId + '/manage');
    await page.getByLabel('Import manuscript file').setInputFiles({
      name: 'chapter.txt', mimeType: 'text/plain', buffer: Buffer.from('Chapter 1\n\nEliza crossed the river.'),
    });
    await page.getByRole('button', { name: 'Import private drafts' }).click();
    await expect.poll(() => startedLookup).toBe(true);
    await expect(page.locator('.ww-import-progress-overlay')).toBeHidden();
    await expect(page.getByRole('heading', { name: chapter.title })).toBeVisible();
    release();
    await page.getByRole('button', { name: 'Review suggested characters' }).click();
    await expect(page.getByRole('dialog').getByText('Eliza', { exact: false })).toBeVisible();
  } finally {
    release();
  }
});
