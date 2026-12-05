import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) {
  test(`guest previews keep their title and account actions visible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const bookId = 'untitled-public-chapter-fixture';
    const chapterId = 'chapter-untitled';
    const bookPath = '/book/' + bookId;
    const readerPath = bookPath + '/chapter/' + chapterId;
    const chapters = [
      { id: chapterId, title: '   ', accessLabel: 'PREVIEW' },
      { id: 'chapter-named', title: 'A chapter with a name', accessLabel: 'SIGN_IN' },
    ].map(chapter => ({ ...chapter, status: 'published', wordCount: 100, viewCount: 0,
      likesCount: 0, commentCount: 0, isLiked: false, contentWarnings: [] }));
    await page.addInitScript(() => {
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/books/' + bookId) return route.fulfill({ json: {
        id: bookId, title: 'The travel journal', summary: 'A title fallback fixture.',
        author: { id: 'fixture-author', name: 'Test Writer', avatarUrl: '' }, coverUrl: '', genres: [], tags: [],
        publicationStatus: 'published', readingStatus: 'Ongoing', ageRating: 'ALL_AGES',
        rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0, chapters,
      } });
      if (path === '/api/books/' + bookId + '/chapters/' + chapterId + '/content') return route.fulfill({ json: {
        bookId, chapterId, chapterTitle: '   ', bookTitle: 'The travel journal', chapterIndex: 0,
        access: 'PREVIEW', content: '<p>An opening excerpt.</p>', previewWordCount: 3, fullWordCount: 100,
      } });
      return route.fulfill({ json: [] });
    });

    await page.goto(bookPath);
    const contents = page.getByRole('complementary', { name: 'Table of contents' });
    await expect(contents.getByRole('link', { name: 'A chapter with a name — Sign in to read' })).toBeVisible();
    await contents.getByRole('link', { name: 'Chapter 1 — Preview' }).click();
    await expect(page).toHaveURL(readerPath);
    await expect(page.getByRole('heading', { name: 'Chapter 1', exact: true })).toBeVisible();
    await expect(page).toHaveTitle('Chapter 1 — The travel journal | WordWeft');
    await expect(page.getByRole('heading', { name: 'Sign in to keep reading' })).toBeVisible();
    const gate = page.getByRole('region', { name: 'Sign in to keep reading' });
    await expect(page.getByRole('navigation', { name: 'Reader controls', exact: true })).toHaveCount(0);
    await gate.getByRole('button', { name: 'Sign in', exact: true }).click({ trial: true });
    await gate.getByRole('button', { name: 'Create account', exact: true }).click({ trial: true });
    await expect(page.getByRole('button', { name: 'Reading appearance and themes' })).toBeVisible();

    await page.getByRole('button', { name: 'Open table of contents', exact: true }).click();
    const readerContents = page.getByRole('dialog', { name: 'Chapters', exact: true });
    await expect(readerContents.getByText('Chapter 1', { exact: true })).toBeVisible();
  });
}
