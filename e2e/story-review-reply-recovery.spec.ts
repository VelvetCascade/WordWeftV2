import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'America/Los_Angeles' });

test('a failed review reply keeps the draft and allows one retry', async ({ page }) => {
  const book = { id: 'review-recovery-book', title: 'A story to discuss', summary: 'A review fixture.',
    author: { id: 'writer', name: 'Fixture Writer' }, coverUrl: '', genres: [], tags: [], chapters: [],
    publicationStatus: 'published', rating: 0, reviewsCount: 1, viewCount: 0, likesCount: 0, commentCount: 0 };
  const review = { id: 'review-one', userId: 'others', user: { id: 'others', name: 'Other Reader', avatarUrl: '/favicon.svg' },
    date: '2026-12-01', rating: 5, comment: 'A thoughtful story.', replies: [] };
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
    await expect(page.getByText('Posted on December 1, 2026')).toBeVisible();
    const reviewer = page.getByRole('link', { name: 'Other Reader', exact: true });
    await expect(reviewer).toHaveAttribute('href', '/author/others');
    await reviewer.focus();
    await expect(reviewer).toBeFocused();
    await page.getByRole('button', { name: 'Reply', exact: true }).click();
    const draft = page.getByPlaceholder('Write a reply...');
    await draft.fill(replyText);
    await page.getByRole('button', { name: 'Chapters', exact: true }).click();
    await expect(draft).toBeHidden();
    await page.getByRole('button', { name: /^Reviews/ }).click();
    await expect(draft).toBeVisible();
    await expect(draft).toHaveValue(replyText);
    await page.getByRole('button', { name: 'Post Reply' }).click();
    await expect(page.getByRole('button', { name: 'Posting reply…' })).toBeDisabled();
    await expect.poll(() => attempts).toBe(1);
    release();
    await expect(page.getByText('Your reply could not be posted. Your draft is still here.')).toBeVisible();
    await expect(draft).toHaveValue(replyText);
    await page.getByRole('button', { name: 'Post Reply' }).click();
    await expect(page.getByText(replyText, { exact: true })).toBeVisible();
    await expect(draft).toBeHidden();
    await expect(page.getByRole('link', { name: 'Current Reader', exact: true })).toHaveAttribute('href', '/author/reader');
    expect(attempts).toBe(2);
  } finally {
    release();
  }
});

test('an older reply response does not remove a newer reply in another thread', async ({ page }) => {
  const book = { id: 'review-response-order', title: 'Two discussions', summary: 'A review fixture.',
    author: { id: 'writer', name: 'Writer' }, genres: [], tags: [], chapters: [],
    publicationStatus: 'published', rating: 0, reviewsCount: 2, viewCount: 0, likesCount: 0, commentCount: 0 };
  const reader = { id: 'reader', name: 'Reader', avatarUrl: '/favicon.svg' };
  const reviews = ['first', 'second'].map(id => ({ id, userId: id, user: { id, name: id, avatarUrl: '/favicon.svg' },
    date: '2026-12-01T10:00:00Z', rating: 5, comment: 'Review ' + id, replies: [] }));
  const withReply = (index: number) => ({ ...reviews[index], replies: [{ id: 'reply-' + index,
    user: reader, content: 'Reply number ' + index, timestamp: '2026-12-05T12:00:00Z' }] });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'review-order-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: { ...reader, username: reader.name, library: [],
      writtenBooks: [], following: [], hasSeenWritingDemo: true } });
    if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
    if (path === '/api/books/' + book.id + '/reviews') return route.fulfill({ json: reviews });
    if (path.endsWith('/reviews/first/reply')) {
      await gate;
      return route.fulfill({ json: [withReply(0), reviews[1]] });
    }
    if (path.endsWith('/reviews/second/reply')) return route.fulfill({ json: [withReply(0), withReply(1)] });
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });
  try {
    await page.goto('/book/' + book.id);
    await page.getByRole('button', { name: /^Reviews/ }).click();
    const cards = page.locator('.ww-story-review-item');
    for (const [index, id] of ['first', 'second'].entries()) {
      const thread = cards.filter({ hasText: 'Review ' + id });
      await thread.getByRole('button', { name: 'Reply', exact: true }).click();
      await thread.getByRole('textbox', { name: 'Reply to review' }).fill('Reply number ' + index);
      await thread.getByRole('button', { name: 'Post Reply' }).click();
    }
    const newer = page.getByText('Reply number 1', { exact: true });
    await expect(newer).toBeVisible();
    release();
    await expect(page.getByText('Reply number 0', { exact: true })).toBeVisible();
    await expect(newer).toBeVisible();
  } finally {
    release();
  }
});

test('story rating and review count update after posting or deleting a review', async ({ page }) => {
  const book = { id: 'review-rating-summary', title: 'A story with ratings', summary: 'A rating fixture.', author: { id: 'writer', name: 'Writer' },
    genres: [], tags: [], chapters: [], publicationStatus: 'published', rating: 2, reviewsCount: 1,
    viewCount: 0, likesCount: 0, commentCount: 0 };
  const reader = { id: 'reader', name: 'Reader', avatarUrl: '/favicon.svg' };
  const review = { id: 'existing-review', userId: 'someone', user: { id: 'someone', name: 'Another reader', avatarUrl: '/favicon.svg' },
    date: '2026-12-01T10:00:00Z', rating: 2, comment: 'A quick read.', replies: [] };
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'review-rating-summary-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      ...reader, username: reader.name, library: [], writtenBooks: [], following: [], hasSeenWritingDemo: true,
    } });
    if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
    if (path === '/api/books/' + book.id + '/reviews') {
      if (route.request().method() === 'POST') return route.fulfill({ json: [review, {
        ...review, id: 'new-review', userId: reader.id, user: reader, rating: 5, comment: 'Worth revisiting.',
      }] });
      return route.fulfill({ json: [review] });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/book/' + book.id);
  const rating = page.locator('.ww-story-stats-v2 > div').filter({ hasText: 'Reader rating' });
  await expect(rating).toContainText('2.0');
  await page.getByRole('button', { name: /^Reviews/ }).click();
  await page.getByRole('button', { name: 'Write a review' }).click();
  const compose = page.getByRole('dialog', { name: 'Rate & review' });
  await compose.getByRole('button', { name: 'Rate 5 out of 5 stars' }).click();
  await compose.getByRole('textbox', { name: 'Your review' }).fill('Worth revisiting.');
  await compose.getByRole('button', { name: 'Post review' }).click();
  await expect(rating).toContainText('3.5');
  await expect(rating).toContainText('2 reviews');

  await page.getByRole('button', { name: 'Delete your review' }).click();
  await page.getByRole('alertdialog', { name: 'Delete your review?' }).getByRole('button', { name: 'Delete review' }).click();
  await expect(rating).toContainText('2.0');
  await expect(rating).toContainText('1 review');
});
