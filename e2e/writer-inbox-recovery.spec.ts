import { expect, test } from '@playwright/test';

for (const failFirstChapterOnRetry of [false, true]) {
  test(failFirstChapterOnRetry ? 'a failed chapter refresh keeps earlier inbox conversations' : 'a reply stays visible when an older writer-inbox refresh finishes', async ({ page }) => {
    const writer = { id: 'writer', name: 'Fixture Writer' };
    const bookId = 'writer-inbox-fixture';
    const chapters = ['first', 'second'].map(id => ({ id, title: id, status: 'published', commentCount: 1 }));
    const parent = { id: 'comment', bookId, chapterId: 'first', userId: 'reader', user: { id: 'reader', name: 'Test Reader' }, parentId: null,
      paragraphIndex: null, content: 'The opening was wonderful.', createdAt: '2026-12-02T12:00:00Z' };
    const replyText = 'Thank you for reading.';
    let attempts = 0;
    let firstReads = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.addInitScript(() => {
      localStorage.setItem('wordweft_jwt', 'writer-inbox-recovery-fixture');
      if (!localStorage.getItem('ww:writer-inbox:writer')) localStorage.setItem('ww:writer-inbox:writer', '2026-12-01T12:00:00Z');
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/users/me') return route.fulfill({ json: {
        id: writer.id, username: writer.name, library: [], following: [], hasSeenWritingDemo: true,
        writtenBooks: [{ id: bookId, title: 'A published story', author: writer,
          genres: [], tags: [], publicationStatus: 'published', chapters }],
      } });
      if (path.endsWith('/first/comments')) {
        if (route.request().method() === 'POST') return route.fulfill({ json: {
          ...parent, id: 'reply', userId: writer.id, user: writer, parentId: parent.id,
          content: replyText, createdAt: '2026-12-05T12:00:00Z',
        } });
        if (++firstReads > 1 && failFirstChapterOnRetry) {
          return route.fulfill({ status: 503, json: { message: 'Temporary first chapter failure' } });
        }
        return route.fulfill({ json: [parent] });
      }
      if (path.endsWith('/second/comments')) {
        if (++attempts === 1) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
        await gate;
        return route.fulfill({ json: [] });
      }
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });
    try {
      await page.goto('/write?view=comments');
      await expect(page.getByText(parent.content)).toBeVisible();
      const alert = page.getByRole('alert').filter({ hasText: 'Some chapter comments could not load' });
      await alert.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => attempts).toBe(2);
      await page.getByRole('button', { name: 'Reply', exact: true }).click();
      await page.getByRole('textbox', { name: 'Your reply' }).fill(replyText);
      await page.getByRole('button', { name: 'Post reply' }).click();
      const reply = page.getByText(replyText, { exact: true });
      await expect(reply).toBeVisible();
      release();
      await expect(page.getByText('Loading reader conversations…')).toBeHidden();
      if (failFirstChapterOnRetry) await expect(alert).toBeVisible();
      await expect(page.getByText(parent.content)).toBeVisible();
      await expect(reply).toBeVisible();
      await page.locator('a[href="/write?view=stories"]').first().click();
      await expect(page).toHaveURL('/write?view=stories');
      const saved = await page.evaluate(() => localStorage.getItem('ww:writer-inbox:writer'));
      if (failFirstChapterOnRetry) expect(saved).toBe('2026-12-01T12:00:00Z');
      else expect(saved).not.toBe('2026-12-01T12:00:00Z');
    } finally {
      release();
    }
  });
}

test('returning from a passage keeps the writer inbox filter and previous-visit baseline', async ({ page }) => {
  const writer = { id: 'writer-return', name: 'Writer' };
  const bookId = 'return-from-inbox';
  const chapter = { id: 'first', title: 'The first chapter', status: 'published', commentCount: 1 };
  const book = { id: bookId, title: 'A reader conversation', author: writer, chapters: [chapter],
    genres: [], tags: [], publicationStatus: 'published' };
  const comment = { id: 'comment', bookId, chapterId: chapter.id, userId: 'reader',
    user: { id: 'reader', name: 'Reader' }, parentId: null, paragraphIndex: null,
    content: 'A new message since the last visit.', createdAt: '2026-12-02T12:00:00Z' };
  const subReply = { ...comment, id: 'reader-reply', parentId: comment.id, content: 'A nested reader reply.' };
  const answer = { ...subReply, id: 'writer-reply', parentId: subReply.id, userId: writer.id, user: writer, content: 'A nested writer answer.' };
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'inbox-return-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    if (!localStorage.getItem('ww:writer-inbox:writer-return')) localStorage.setItem('ww:writer-inbox:writer-return', '2026-12-01T12:00:00Z');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: writer.id, username: writer.name, library: [], following: [], hasSeenWritingDemo: true, writtenBooks: [book],
    } });
    if (path === '/api/books/' + bookId) return route.fulfill({ json: book });
    if (path.endsWith('/content')) return route.fulfill({ json: {
      bookId, bookTitle: book.title, chapterId: chapter.id, chapterTitle: chapter.title, chapterIndex: 0,
      access: 'FULL', content: '<p>The opening passage.</p>', previewWordCount: 3, fullWordCount: 3,
    } });
    if (path.endsWith('/comments')) return route.fulfill({ json: [comment, subReply, answer] });
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/write?view=comments');
  const filter = page.getByRole('button', { name: 'New', exact: true });
  const story = page.getByRole('combobox', { name: 'Story' });
  await filter.click();
  await story.selectOption(bookId);
  await expect(page.getByText(comment.content)).toBeVisible();
  await page.getByRole('link', { name: 'Open chapter' }).click();
  await expect(page).toHaveURL('/book/' + bookId + '/chapter/' + chapter.id);
  await page.goBack();
  await expect(page).toHaveURL('/write?view=comments');
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(story).toHaveValue(bookId);
  await expect(page.getByText(comment.content)).toBeVisible();
  await expect(page.getByText(answer.content)).toBeVisible();
  await page.getByRole('button', { name: 'Replied', exact: true }).click();
  await expect(page.getByText(answer.content)).toBeVisible();
});
