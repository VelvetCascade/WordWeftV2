import { expect, test } from '@playwright/test';

test('choosing the server draft keeps a recoverable device copy after the next save', async ({ page }) => {
  const bookId = 'device-copy-story';
  const chapterId = 'device-copy-chapter';
  const author = { id: 'device-copy-writer', name: 'Fixture Writer', avatarUrl: '', bio: '' };
  const original = { id: chapterId, title: 'A chapter with two versions', status: 'draft',
    content: '<p>The starting draft.</p>', editRevision: 1, contentWarnings: [], disclaimerNote: '' };
  let server = { ...original };
  let conflict = true;
  const user = () => ({ id: author.id, username: author.name, avatarUrl: '', library: [], following: [],
    hasSeenWritingDemo: true, writtenBooks: [{ id: bookId, title: 'A draft conflict fixture',
      author, coverUrl: '', genres: [], tags: [], publicationStatus: 'draft', ageRating: 'ALL_AGES', chapters: [server] }],
  });
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'device-copy-fixture-token');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: user() });
    if (path === `/api/books/${bookId}/chapters/${chapterId}/edit-session`) return route.fulfill({ json: server });
    if (path === `/api/books/${bookId}/chapters/${chapterId}` && route.request().method() === 'PATCH') {
      if (conflict) {
        conflict = false;
        server = { ...server, content: '<p>The newer server draft.</p>', editRevision: 2 };
        return route.fulfill({ status: 409, json: { message: 'Revision conflict.' } });
      }
      const payload = route.request().postDataJSON();
      expect(payload.expectedRevision).toBe(server.editRevision);
      server = { ...server, ...payload.data, editRevision: server.editRevision + 1 };
      return route.fulfill({ json: user(), headers: { 'X-Chapter-Revision': String(server.editRevision) } });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  await page.goto(`/write/book/${bookId}/chapter/${chapterId}/edit`);
  const editor = page.locator('.rte-content[contenteditable=true]');
  await expect(editor).toContainText('The starting draft.');
  await editor.fill('My original device copy.');
  const compare = page.getByRole('button', { name: 'Compare server draft', exact: true });
  await expect(compare).toBeVisible();
  await compare.click();
  await expect(page.getByRole('region', { name: 'Compare manuscript versions' })).toContainText('The newer server draft.');
  const useServer = page.getByRole('button', { name: 'Use server draft; keep my device copy' });
  const restoreStorage = await page.evaluateHandle(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.includes(':backup:')) throw new DOMException('Device quota full', 'QuotaExceededError');
      set.call(this, key, value);
    };
    return () => { Storage.prototype.setItem = set; };
  });
  try {
    await useServer.click();
    await expect(page.getByRole('alert')).toContainText('Your device draft could not be verified.');
    await expect(editor).toContainText('My original device copy.');
  } finally {
    await restoreStorage.evaluate(restore => restore());
    await restoreStorage.dispose();
  }
  await useServer.click();
  await expect(editor).toContainText('The newer server draft.');
  await editor.fill('Fresh edits made after switching to the server draft.');
  await expect.poll(() => server.content).toContain('Fresh edits made after switching');
  await expect(page.locator('.ww-editor-save-state')).toHaveText('All changes saved');
  await page.reload();
  await expect(editor).toContainText('Fresh edits made after switching');
  const recover = page.getByRole('button', { name: 'Recover draft', exact: true });
  await expect(recover).toBeVisible();
  await recover.click();
  await expect(editor).toContainText('My original device copy.');
  await expect(page.getByText('This device draft started from an older server revision.', { exact: false })).toBeVisible();
  expect(server.content).toContain('Fresh edits made after switching');
});
