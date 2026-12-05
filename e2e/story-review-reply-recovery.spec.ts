import { expect, test } from '@playwright/test';

test('a failed review reply keeps the draft and allows one retry', async ({ page }) => {
  const book = { id: 'review-recovery-book', title: 'A story to discuss', summary: 'A review fixture.',
    author: { id: 'writer', name: 'Fixture Writer' }, coverUrl: '', genres: [], tags: [], chapters: [],
    publicationStatus: 'published', rating: 0, reviewsCount: 1, viewCount: 0, likesCount: 0, commentCount: 0 };
  const review = { id: 'review-one', userId: 'others', user: { id: 'others', name: 'Other Reader', avatarUrl: '/favicon.svg' },
    date: '2026-12-01T10:00:00Z', rating: 5, comment: 'A thoughtful story.', replies: [] };
  const replyText = 'The ending stayed with me.';
  let attempts = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'review-recovery-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: 'reader', username: 'Current Reader', avatarUrl: '/favicon.svg', library: [], writtenBooks: [], following: [], hasSeenWritingDemo: true,
    } });
    if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
    if (path === '/api/books/' + book.id + '/reviews') return route.fulfill({ json: [review] });
    if (path.endsWith('/reviews/' + review.id + '/reply')) {
      expect(route.request().postDataJSON()).toEqual({ content: replyText });
      if (++attempts === 1) {
        await gate;
        return route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } });
      }
      return route.fulfill({ json: [{ ...review, replies: [{ id: 'reply-one',
        user: { id: 'reader', name: 'Current Reader', avatarUrl: '/favicon.svg' }, content: replyText, timestamp: '2026-12-05T12:00:00Z' }] }] });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });
  try {
    await page.goto('/book/' + book.id);
    await page.getByRole('button', { name: /^Reviews/ }).click();
    await page.getByRole('button', { name: 'Reply', exact: true }).click();
    const draft = page.getByPlaceholder('Write a reply...');
    await draft.fill(replyText);
    await page.getByRole('button', { name: 'Post Reply' }).click();
    await expect(page.getByRole('button', { name: 'Posting reply…' })).toBeDisabled();
    await expect.poll(() => attempts).toBe(1);
    release();
    await expect(page.getByText('Your reply could not be posted. Your draft is still here.')).toBeVisible();
    await expect(draft).toHaveValue(replyText);
    await page.getByRole('button', { name: 'Post Reply' }).click();
    await expect(page.getByText(replyText, { exact: true })).toBeVisible();
    await expect(draft).toBeHidden();
    expect(attempts).toBe(2);
  } finally {
    release();
  }
});
