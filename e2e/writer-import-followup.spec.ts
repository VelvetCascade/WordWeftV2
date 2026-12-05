import { expect, test } from '@playwright/test';

test('a completed manuscript import does not wait for optional character suggestions', async ({ page }) => {
  const bookId = 'import-followup-story';
  const writer = { id: 'writer', name: 'Writer' };
  const chapter = { id: 'imported', title: 'An imported chapter', status: 'draft', wordCount: 11,
    viewCount: 0, likesCount: 0, commentCount: 0 };
  const existing = { ...chapter, id: 'existing', title: 'Previous private draft' };
  const user = (imported = false) => ({ id: writer.id, username: writer.name, library: [], following: [],
    hasSeenWritingDemo: true, writtenBooks: [{ id: bookId, title: 'An import fixture', author: writer,
      genres: [], tags: [], publicationStatus: 'draft', chapters: imported ? [existing, chapter] : [existing] }] });
  let startedLookup = false;
  const addedNames: string[] = [];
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
      user: user(true), result: { importedChapters: 1, totalChapters: 1, characterCandidates: ['Eliza', 'Tobias'], importId: 'fixture-import', chapterIds: [chapter.id] },
    } });
    if (path === '/api/characters' && route.request().method() === 'POST') {
      const { name } = route.request().postDataJSON();
      addedNames.push(name);
      if (name === 'Tobias' && addedNames.filter(item => item === 'Tobias').length === 1) {
        return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
      }
      return route.fulfill({ json: { id: name.toLowerCase(), name } });
    }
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
    await page.getByRole('button', { name: 'View imported chapters' }).click();
    await expect(page.getByRole('heading', { name: chapter.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: existing.title })).toBeHidden();
    await page.getByRole('button', { name: 'Show all chapters' }).click();
    await expect(page.getByRole('heading', { name: existing.title })).toBeVisible();
    release();
    await page.getByRole('button', { name: 'Review suggested characters' }).click();
    const suggestions = page.getByRole('dialog', { name: 'Import complete' });
    await suggestions.getByRole('checkbox', { name: 'Eliza' }).check();
    await suggestions.getByRole('checkbox', { name: 'Tobias' }).check();
    await suggestions.getByRole('button', { name: 'Add 2 characters' }).click();
    await expect(suggestions.getByRole('alert')).toContainText('1 character couldn’t be added');
    await expect(suggestions.getByRole('checkbox', { name: 'Eliza' })).toHaveCount(0);
    await expect(suggestions.getByRole('checkbox', { name: 'Tobias' })).toBeChecked();
    await suggestions.getByRole('button', { name: 'Add 1 character' }).click();
    await expect(suggestions).toBeHidden();
    expect(addedNames).toEqual(['Eliza', 'Tobias', 'Tobias']);
  } finally {
    release();
  }
});

test('canceling a manuscript preview aborts its request and allows a different file', async ({ page }) => {
  const writer = { id: 'writer', name: 'Writer' };
  const bookId = 'cancel-manuscript-preview';
  let preflights = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'cancel-preview-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: writer.id, username: writer.name, library: [], following: [], hasSeenWritingDemo: true,
      writtenBooks: [{ id: bookId, title: 'An import fixture', author: writer, genres: [], tags: [],
        publicationStatus: 'draft', chapters: [] }],
    } });
    if (path.endsWith('/import/preflight')) {
      if (++preflights === 1) {
        await gate;
        return route.fulfill({ json: { chapters: [{ title: 'First chapter', wordCount: 8 }], warnings: [] } }).catch(() => {});
      }
      if (preflights === 3) return route.fulfill({ json: { chapters: [{ title: 'Malformed preview', wordCount: 5 }], warnings: null } });
      if (preflights === 4) return route.fulfill({ json: { chapters: [{ title: 'Recovered preview', wordCount: 5 }], warnings: [] } });
      return route.fulfill({ json: { chapters: [{ title: 'Second file chapter', wordCount: 10 }], warnings: [] } });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });
  try {
    await page.goto('/write/book/' + bookId + '/manage');
    const input = page.getByLabel('Import manuscript file');
    await input.setInputFiles({ name: 'first.txt', mimeType: 'text/plain', buffer: Buffer.from('Chapter 1\n\nFirst text.') });
    await expect.poll(() => preflights).toBe(1);
    const canceled = page.waitForEvent('requestfailed', { predicate: request => request.url().endsWith('/import/preflight'), timeout: 5000 });
    await page.getByRole('button', { name: 'Cancel import' }).click();
    await canceled;
    await input.setInputFiles({ name: 'second.txt', mimeType: 'text/plain', buffer: Buffer.from('Chapter 1\n\nSecond text.') });
    await expect(page.getByRole('dialog').getByText('Second file chapter')).toBeVisible();
    expect(preflights).toBe(2);
    await page.getByRole('button', { name: 'Cancel import' }).click();
    await input.setInputFiles({ name: 'third.txt', mimeType: 'text/plain', buffer: Buffer.from('Chapter 1\n\nThird text.') });
    const dialog = page.getByRole('dialog', { name: 'Review manuscript import' });
    await expect(dialog.getByRole('alert')).toContainText('The manuscript preview was incomplete.');
    await expect(dialog.getByRole('button', { name: 'Import private drafts' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Check manuscript again' }).click();
    await expect(dialog.getByText('Recovered preview')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Import private drafts' })).toBeEnabled();
    expect(preflights).toBe(4);
  } finally {
    release();
  }
});

test('an unconfirmed import refreshes the chapter list without resubmitting', async ({ page }) => {
  const bookId = 'unconfirmed-import';
  const writer = { id: 'writer', name: 'Writer' };
  const chapter = { id: 'committed-chapter', title: 'Already imported', status: 'draft',
    wordCount: 9, viewCount: 0, commentCount: 0, likesCount: 0 };
  let committed = false;
  let writes = 0;
  const user = () => ({ id: writer.id, username: writer.name, library: [], following: [], hasSeenWritingDemo: true,
    writtenBooks: [{ id: bookId, title: 'Import confirmation fixture', author: writer, genres: [], tags: [],
      publicationStatus: 'draft', chapters: committed ? [chapter] : [] }] });
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'unconfirmed-import-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: user() });
    if (path.endsWith('/import/preflight')) return route.fulfill({ json: {
      chapters: [{ title: chapter.title, wordCount: 9 }], warnings: [],
    } });
    if (path.endsWith('/import')) {
      writes++;
      committed = true;
      return route.fulfill({ status: 503, json: { message: 'The response could not be returned' } });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/write/book/' + bookId + '/manage');
  await page.getByLabel('Import manuscript file').setInputFiles({
    name: 'chapter.txt', mimeType: 'text/plain', buffer: Buffer.from('Chapter 1\n\nA short draft.'),
  });
  await page.getByRole('button', { name: 'Import private drafts' }).click();
  await expect(page.getByRole('alert')).toContainText('Check the chapter list before trying again.');
  await expect(page.getByRole('heading', { name: chapter.title })).toBeVisible();
  await expect(page.locator('.ww-import-progress-overlay')).toBeHidden();
  expect(writes).toBe(1);
});
