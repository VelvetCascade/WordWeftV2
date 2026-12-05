import { expect, test } from '@playwright/test';

const bookId = 'preview-auth-return-fixture';
const token = 'fixture-auth-return-token';
const chapters = [
  { id: 'preview-opening', title: 'An opening preview', accessLabel: 'PREVIEW' },
  { id: 'locked-sequel', title: 'The next chapter', accessLabel: 'SIGN_IN' },
].map(chapter => ({ ...chapter, status: 'published', wordCount: 100, viewCount: 0,
  likesCount: 0, commentCount: 0, isLiked: false, contentWarnings: [] }));
const user = { id: 'fixture-reader', name: 'Fixture Reader', username: 'Fixture Reader',
  email: 'reader@example.test', avatarUrl: '', library: [], writtenBooks: [], following: [], hasSeenWritingDemo: true };

for (const { chapterIndex, abandon, blockIntent } of [
  { chapterIndex: 0, abandon: false, blockIntent: false },
  { chapterIndex: 1, abandon: false, blockIntent: false },
  { chapterIndex: 0, abandon: true, blockIntent: false },
  { chapterIndex: 0, abandon: false, blockIntent: true },
]) {
  const name = blockIntent ? 'preview signup opens even if the browser blocks the return intent' : abandon ? 'leaving preview signup does not hijack an unrelated sign-in'
    : `account buttons keep the original ${chapterIndex === 0 ? 'preview' : 'locked'} chapter through sign-in`;
  test(name, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(blocked => {
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
      if (blocked) {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (this === window.sessionStorage && key === 'ww_reader_auth_intent') {
            throw new DOMException('Storage blocked by the test browser', 'SecurityError');
          }
          setItem.call(this, key, value);
        };
      }
    }, blockIntent);
    await page.route('https://accounts.google.com/**', route => route.abort());
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/auth/login') return route.fulfill({ json: { token } });
      if (path === '/api/users/me') return route.fulfill({ json: user });
      if (path === '/api/books/' + bookId) return route.fulfill({ json: {
        id: bookId, title: 'Reading through sign-in', summary: 'An account-return fixture.',
        author: { id: 'fixture-author', name: 'Fixture Writer', avatarUrl: '', bio: '' },
        coverUrl: '', genres: [], tags: [], publicationStatus: 'published', readingStatus: 'Ongoing',
        ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0, chapters,
      } });
      const index = chapters.findIndex(chapter => path === '/api/books/' + bookId + '/chapters/' + chapter.id + '/content');
      if (index >= 0) {
        const signedIn = route.request().headers().authorization === 'Bearer ' + token;
        if (!signedIn && index === 1) return route.fulfill({ status: 401, json: { errorCode: 'AUTH_REQUIRED' } });
        const chapter = chapters[index];
        return route.fulfill({ json: {
          bookId, chapterId: chapter.id, chapterTitle: chapter.title, chapterIndex: index,
          access: signedIn ? 'FULL' : 'PREVIEW',
          content: signedIn ? '<p>The complete text of ' + chapter.title + '.</p>' : '<p>A short preview.</p>',
          previewWordCount: 3, fullWordCount: 100,
        } });
      }
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });
    const chapter = chapters[chapterIndex];
    const readerPath = '/book/' + bookId + '/chapter/' + chapter.id;
    await page.goto(readerPath);
    const gate = page.getByRole('region', { name: chapterIndex === 0 ? 'Sign in to keep reading' : 'Sign in to read this chapter' });
    if (chapterIndex === 0) {
      await gate.getByRole('button', { name: 'Create account', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Create an account', exact: true })).toBeVisible();
      if (blockIntent) {
        await expect(page).toHaveURL('/auth?view=signup');
        expect(await page.evaluate(() => sessionStorage.getItem('ww_reader_auth_intent'))).toBeNull();
        return;
      }
      if (abandon) {
        await page.goBack();
        await expect(page).toHaveURL(readerPath);
        await expect.poll(() => page.evaluate(() => sessionStorage.getItem('ww_reader_auth_intent'))).toBeNull();
        await page.getByRole('button', { name: 'Back to Reading through sign-in' }).click();
        await expect(page).toHaveURL('/book/' + bookId);
        await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Sign in', exact: true }).click();
      } else {
        // Switching forms inside one flow should preserve the return location.
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      }
    } else {
      await gate.getByRole('button', { name: 'Sign in', exact: true }).click();
    }
    await expect(page.getByRole('heading', { name: 'Welcome back', exact: true })).toBeVisible();
    await page.getByLabel('Email Address', { exact: true }).fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill('FixturePassword1!');
    await page.getByRole('button', { name: /^sign in$/i }).click();
    if (abandon) {
      await expect(page).toHaveURL('/home');
      await expect(page.locator('.reader-copy')).toHaveCount(0);
    } else {
      await expect(page).toHaveURL(readerPath);
      await expect(page.locator('.reader-copy')).toContainText('The complete text of ' + chapter.title);
      await expect(page.getByRole('navigation', { name: 'Reader controls', exact: true })).toBeVisible();
    }
  });
}


test('a direct public signup link selects the signup form', async ({ page }) => {
  await page.route('https://accounts.google.com/**', route => route.abort());
  await page.goto('/auth?view=signup');
  await expect(page.getByRole('heading', { name: 'Create an account', exact: true })).toBeVisible();
  await page.goto('/auth?view=login');
  await expect(page.getByRole('heading', { name: 'Welcome back', exact: true })).toBeVisible();
  await page.goto('/auth?view=unknown');
  await expect(page.getByRole('heading', { name: 'Welcome back', exact: true })).toBeVisible();
});
