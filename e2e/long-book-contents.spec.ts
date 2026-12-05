import { expect, test } from '@playwright/test';

const story = {
  id: 'long-book-fixture', title: 'A Long Story', summary: 'Twelve chapters to explore.',
  author: { id: 'fixture-author', name: 'Test Author', avatarUrl: '', bio: '' },
  coverUrl: '', genres: ['Adventure'], tags: [], publicationStatus: 'published',
  readingStatus: 'Completed', ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0,
  viewCount: 0, likesCount: 0, commentCount: 0,
  chapters: Array.from({ length: 12 }, (_, i) => ({
    id: 'chapter-' + (i + 1), title: 'The crossing, part ' + (i + 1),
    status: 'published', wordCount: 120, viewCount: 0, likesCount: 0,
    commentCount: 0, isLiked: false, contentWarnings: [],
  })),
};
const storyPath = '/book/' + story.id;
const last = story.chapters[11];
const chapterPath = storyPath + '/chapter/' + last.id;

for (const width of [390, 1440]) {
  test(`chapter twelve is available in the rail and return restores its scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.addInitScript(() => {
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/books/' + story.id) return route.fulfill({ json: story });
      if (path === '/api/books/' + story.id + '/chapters/' + last.id + '/content') {
        return route.fulfill({ json: {
          bookId: story.id, bookTitle: story.title, chapterId: last.id, chapterTitle: last.title,
          chapterIndex: 11, access: 'FULL', content: '<p>We finally crossed the river.</p>',
          previewWordCount: 120, fullWordCount: 120,
        } });
      }
      return route.fulfill({ json: [] });
    });

    await page.goto(storyPath);
    const rail = page.getByRole('complementary', { name: 'Table of contents' });
    const railScroller = rail.locator('.ww-story-contents-scroll');
    const lateChapter = rail.getByRole('link', { name: /^The crossing, part 12/ });
    await expect(rail.getByRole('link')).toHaveCount(12);
    await lateChapter.scrollIntoViewIfNeeded();
    const railScrollBefore = await railScroller.evaluate(el => el.scrollTop);
    expect(railScrollBefore).toBeGreaterThan(0);
    await lateChapter.click();
    await expect(page).toHaveURL(chapterPath);
    await expect(page.locator('.reader-copy')).toContainText('We finally crossed the river.');
    await page.getByRole('button', { name: 'Back to A Long Story' }).click();
    await expect(page).toHaveURL(storyPath);
    await expect(rail.getByRole('link')).toHaveCount(12);
    await expect.poll(() => railScroller.evaluate(el => el.scrollTop)).toBeGreaterThanOrEqual(railScrollBefore - 2);
  });
}
