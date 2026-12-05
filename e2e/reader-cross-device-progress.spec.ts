import { expect, test } from '@playwright/test';

for (const reloadSameTab of [false, true]) {
  test(reloadSameTab ? 'layout scroll during reload does not override the saved paragraph' : 'saved desktop progress restores the same paragraph on mobile', async ({ page, context }) => {
    const bookId = 'cross-device-story';
    const chapter = { id: 'chapter-one', title: 'The Crossing', status: 'published', wordCount: 1800 };
    const book = { id: bookId, title: 'Fixture Story', author: { id: 'writer', name: 'Writer' },
      genres: [], tags: [], chapters: [chapter], publicationStatus: 'published', ageRating: 'ALL_AGES' };
    const content = Array.from({ length: 35 }, (_, index) =>
      '<p>Passage ' + index + '. ' + 'The river passed slowly through the valley, between steep rocks and old trees. '.repeat(5) + '</p>').join('');
    let stored: { overallProgress: number; chapters: Record<string, any> } | null = null;
    let writes = 0;
    let keepDesktopSnapshot = false;
    await page.setViewportSize({ width: 1440, height: 850 });
    await context.addInitScript(() => {
      localStorage.setItem('wordweft_jwt', 'cross-device-fixture');
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await context.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/users/me') return route.fulfill({ json: {
        id: 'reader', username: 'Reader', library: [], writtenBooks: [], following: [], hasSeenWritingDemo: true,
      } });
      if (path === '/api/books/' + bookId) return route.fulfill({ json: book });
      if (path.endsWith('/content')) return route.fulfill({ json: {
        bookId, bookTitle: book.title, chapterId: chapter.id, chapterTitle: chapter.title, chapterIndex: 0,
        access: 'FULL', content, previewWordCount: 1800, fullWordCount: 1800,
      } });
      if (path === '/api/reading/progress/' + bookId) return route.fulfill({ json: stored });
      if (path === '/api/reading/progress' && route.request().method() === 'POST') {
        const { chapterData } = route.request().postDataJSON();
        writes++;
        if (!keepDesktopSnapshot) stored = { overallProgress: chapterData.progress, chapters: { [chapter.id]: {
          progress: chapterData.progress, scrollPosition: chapterData.scroll,
          ...(chapterData.paragraphIndex === undefined ? {} : { paragraphIndex: chapterData.paragraphIndex }),
        } } };
        return route.fulfill({ json: stored });
      }
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });

    const path = '/book/' + bookId + '/chapter/' + chapter.id;
    const initialRead = page.waitForResponse(response => response.url().endsWith('/api/reading/progress/' + bookId));
    await page.goto(path);
    const paragraph = page.locator('#paragraph-12');
    await expect(paragraph).toBeVisible();
    await initialRead;
    await paragraph.evaluate(element => window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - 140, behavior: 'instant' }));
    await expect.poll(() => writes).toBeGreaterThan(0);
    await expect.poll(() => stored?.chapters[chapter.id]?.scrollPosition).toBeGreaterThan(500);

    await expect.poll(() => stored?.chapters[chapter.id]?.paragraphIndex).toBe(12);
    keepDesktopSnapshot = true;
    const mobile = reloadSameTab ? page : await context.newPage();
    await mobile.setViewportSize({ width: 390, height: 850 });
    if (reloadSameTab) await mobile.reload();
    else await mobile.goto(path);
    const mobileParagraph = mobile.locator('#paragraph-12');
    await expect(mobileParagraph).toBeVisible();
    await expect.poll(() => mobileParagraph.evaluate(element => element.getBoundingClientRect().top)).toBeLessThan(250);
    await expect.poll(() => mobileParagraph.evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThan(-10);
    if (reloadSameTab) {
      keepDesktopSnapshot = false;
      await mobile.mouse.move(180, 330);
      await mobile.mouse.wheel(0, 900);
      await expect.poll(() => stored?.chapters[chapter.id]?.paragraphIndex).toBeGreaterThan(12);
    }
  });
}
