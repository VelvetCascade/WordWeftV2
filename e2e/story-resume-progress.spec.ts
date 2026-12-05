import { expect, test } from '@playwright/test';

for (const [name, failsFirst, failsInReader] of [
  ['the story waits for saved progress before choosing where to read', false, false],
  ['a story can retry a failed reading-position lookup', true, false],
  ['the reader keeps the saved position when its follow-up lookup fails', false, true],
] as const) {
  test(name, async ({ page }) => {
    const id = 'resume-fixture';
    const chapters = ['first', 'second'].map((chapterId, index) => ({
      id: chapterId, title: `The crossing, part ${index + 1}`, status: 'published',
      wordCount: 120, viewCount: 0, likesCount: 0, commentCount: 0,
    }));
    const book = { id, title: 'A story to return to', summary: 'A fixture story.',
      author: { id: 'writer', name: 'Fixture Writer', avatarUrl: '', bio: '' },
      coverUrl: '', genres: ['Adventure'], tags: [], publicationStatus: 'published',
      readingStatus: 'Ongoing', ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0, chapters };
    const progress = { overallProgress: 75, lastReadChapterId: 'second', lastReadChapterIndex: 1,
      chapters: { first: { progress: 100, scrollPosition: 1000 }, second: { progress: 50, scrollPosition: 500 } } };
    let requestCount = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.addInitScript(() => {
      localStorage.setItem('wordweft_jwt', 'story-resume-fixture');
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/users/me') return route.fulfill({ json: {
        id: 'fixture-reader', username: 'Fixture Reader', avatarUrl: '', library: [],
        writtenBooks: [], following: [], hasSeenWritingDemo: true,
      } });
      if (path === '/api/books/' + id) return route.fulfill({ json: book });
      if (path === '/api/reading/progress/' + id) {
        requestCount++;
        if ((requestCount === 1 && failsFirst) || (failsInReader && new URL(page.url()).pathname.includes('/chapter/'))) {
          return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
        }
        await gate;
        return route.fulfill({ json: progress });
      }
      if (path.endsWith('/second/content')) return route.fulfill({ json: {
        bookId: id, bookTitle: book.title, chapterId: 'second', chapterTitle: chapters[1].title,
        chapterIndex: 1, access: 'FULL', content: '<p>The second chapter.</p>' + '<p>A long stretch of the crossing before the river reaches the sea.</p>'.repeat(100), previewWordCount: 120, fullWordCount: 120,
      } });
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });

    try {
      await page.goto('/book/' + id);
      await expect(page.getByRole('heading', { name: book.title, exact: true })).toBeVisible();
      if (failsFirst) {
        await expect(page.getByRole('button', { name: 'Read from beginning' })).toBeEnabled();
        await page.getByRole('button', { name: 'Retry reading progress' }).click();
      }
      await expect(page.getByRole('button', { name: 'Finding your place…' })).toBeDisabled();
      await expect(page.getByRole('complementary', { name: 'Table of contents' }).getByRole('link')).toHaveCount(2);
      release();
      await page.getByRole('button', { name: 'Continue reading' }).click();
      await expect(page).toHaveURL('/book/' + id + '/chapter/second');
      await expect(page.locator('.reader-copy')).toContainText('The second chapter.');
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(450);
    } finally {
      release();
    }
  });
}
