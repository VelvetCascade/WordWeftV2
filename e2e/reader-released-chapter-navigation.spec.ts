import { expect, test } from '@playwright/test';

test('the reader dock skips draft and scheduled chapters in both directions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.addInitScript(() => {
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  const storyId = 'chapter-navigation-fixture';
  const storyPath = '/book/' + storyId;
  const chapters = [
    ['unreleased-first', 'draft'], ['published-first', 'published'], ['draft-between', 'draft'],
    ['scheduled-between', 'scheduled'], ['published-last', 'published'], ['unreleased-last', 'scheduled'],
  ].map(([id, status]) => ({ id, status, title: id.replaceAll('-', ' '), wordCount: 120,
    viewCount: 0, likesCount: 0, commentCount: 0, isLiked: false, contentWarnings: [] }));
  const requested: string[] = [];
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/books/' + storyId) return route.fulfill({ json: {
      id: storyId, title: 'A story with upcoming chapters', summary: 'The reading order matters.',
      author: { id: 'test-author', name: 'Test Author', avatarUrl: '', bio: '' }, coverUrl: '',
      genres: ['Adventure'], tags: [], publicationStatus: 'published', readingStatus: 'Ongoing',
      ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0, chapters,
    } });
    const ch = chapters.find(item => path === '/api/books/' + storyId + '/chapters/' + item.id + '/content');
    if (ch) {
      requested.push(ch.id);
      if (ch.status !== 'published') return route.fulfill({ status: 404, json: {} });
      return route.fulfill({ json: {
        bookId: storyId, chapterId: ch.id, chapterTitle: ch.title, chapterIndex: chapters.indexOf(ch),
        access: 'FULL', content: '<p>Reading ' + ch.title + '.</p>', previewWordCount: 120, fullWordCount: 120,
      } });
    }
    return route.fulfill({ json: [] });
  });

  const first = storyPath + '/chapter/published-first';
  const last = storyPath + '/chapter/published-last';
  await page.goto(first);
  const controls = page.getByRole('navigation', { name: 'Reader controls' });
  const next = controls.getByRole('button', { name: 'Next chapter' });
  const previous = controls.getByRole('button', { name: 'Previous chapter' });
  await next.click();
  await expect(page).toHaveURL(last);
  await expect(page.locator('.reader-copy')).toContainText('Reading published last.');
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(page).toHaveURL(first);
  await expect(page.locator('.reader-copy')).toContainText('Reading published first.');
  await expect(previous).toBeDisabled();
  expect(requested).toEqual(['published-first', 'published-last', 'published-first']);
});
