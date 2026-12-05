import { expect, test } from '@playwright/test';

test('a dismissed release review cannot replace the next review with stale details', async ({ page }) => {
  const bookId = 'latest-review-story';
  const chapterId = 'latest-review-chapter';
  const author = { id: 'review-writer', name: 'Fixture Writer', avatarUrl: '', bio: '' };
  let revision = 1;
  const chapter = () => ({ id: chapterId, title: 'The release draft', status: 'draft', content: '<p>A manuscript ready to review.</p>',
    editRevision: revision, contentWarnings: [], disclaimerNote: '' });
  const user = () => ({ id: author.id, username: author.name, avatarUrl: '', library: [], following: [],
    hasSeenWritingDemo: true, writtenBooks: [{ id: bookId, title: 'A release review fixture',
      author, coverUrl: '', genres: [], tags: [], publicationStatus: 'draft', ageRating: 'ALL_AGES', chapters: [chapter()] }],
  });
  const impact = (fresh: boolean) => ({ reviewToken: fresh ? 'fresh-review' : 'stale-review', storyBecomesPublic: true,
    resultingAgeRating: fresh ? 'ALL_AGES' : 'TEEN_13', publishedUpdatesIncluded: false,
    chapters: [{ id: chapterId, number: 1, title: fresh ? 'Current release decision' : 'Discarded release decision',
      status: 'draft', contentWarnings: [], wordCount: 15, complete: true, changeType: 'NEW' }],
  });
  const chapterApi = `/api/books/${bookId}/chapters/${chapterId}`;
  let impactRequests = 0;
  let releaseOld!: () => void;
  const oldResponseGate = new Promise<void>(resolve => { releaseOld = resolve; });
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'release-review-fixture-token');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: user() });
    if (path === chapterApi + '/edit-session') return route.fulfill({ json: chapter() });
    if (path === chapterApi && route.request().method() === 'PATCH') {
      expect(route.request().postDataJSON().expectedRevision).toBe(revision);
      return route.fulfill({ json: user(), headers: { 'X-Chapter-Revision': String(++revision) } });
    }
    if (path === chapterApi + '/publication-impact') {
      const request = ++impactRequests;
      if (request === 1) await oldResponseGate;
      return route.fulfill({ json: impact(request > 1) });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  try {
    await page.goto(`/write/book/${bookId}/chapter/${chapterId}/edit`);
    await expect(page.locator('.rte-content')).toContainText('A manuscript ready to review.');
    const publish = page.getByRole('button', { name: 'Publish', exact: true });
    const review = page.getByRole('dialog', { name: 'Review the complete release' });
    await publish.click();
    await expect.poll(() => impactRequests).toBe(1);
    await review.getByRole('button', { name: 'Close publishing review' }).click();
    await expect(review).toBeHidden();

    await publish.click();
    await expect(review.getByText('Chapter 1: Current release decision')).toBeVisible();
    const oldResponse = page.waitForResponse(response => new URL(response.url()).pathname === chapterApi + '/publication-impact');
    releaseOld();
    await (await oldResponse).finished();
    // Allow the response handler and React to finish rendering before checking the surviving review.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(review.getByText('Chapter 1: Current release decision')).toBeVisible({ timeout: 1500 });
    await expect(review.getByText('Chapter 1: Discarded release decision')).toHaveCount(0);
    await expect(review.getByRole('button', { name: 'Publish this release' })).toBeDisabled();
  } finally {
    releaseOld();
  }
});
