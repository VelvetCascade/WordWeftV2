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
    } finally {
      release();
    }
  });
}
