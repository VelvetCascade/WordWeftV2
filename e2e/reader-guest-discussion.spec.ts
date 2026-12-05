import { expect, test } from '@playwright/test';

test('a guest can read the chapter discussion and sign in where it is needed', async ({ page }) => {
    const id = 'guest-discussion-book';
    const chapter = 'opening';
    const book = { id, title: 'A chapter for everyone', author: { id: 'guest-fixture-writer', name: 'Fixture Writer', avatarUrl: '' },
        genres: [], tags: [], coverUrl: '', publicationStatus: 'published', readingStatus: 'Ongoing', ageRating: 'ALL_AGES',
        chapters: [{ id: chapter, title: 'The opening', status: 'published', wordCount: 100, likesCount: 0, viewCount: 0, commentCount: 1 }] };
    const comment = { id: 'public-reader-comment', user: { id: 'another-reader', name: 'Another Reader', avatarUrl: '' },
        paragraphIndex: null, parentId: null, content: 'A public chapter comment.', createdAt: '2026-12-01T12:00:00Z' };
    let posted = 0;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('https://accounts.google.com/**', route => route.abort());
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/auth/login') return route.fulfill({ json: { token: 'guest-discussion-fixture-token' } });
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'guest-now-reader', username: 'Fixture Reader', email: 'reader@example.test', avatarUrl: '',
            library: [], writtenBooks: [], following: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/books/' + id) return route.fulfill({ json: book });
        if (path === '/api/books/' + id + '/chapters/' + chapter + '/content') return route.fulfill({ json: {
            bookId: id, bookTitle: book.title, chapterId: chapter, chapterTitle: 'The opening', chapterIndex: 0,
            access: 'FULL', content: '<p>An open chapter to read.</p>', previewWordCount: 5, fullWordCount: 5,
        } });
        if (path.endsWith('/comments')) {
            if (route.request().method() === 'POST') posted++;
            return route.fulfill({ json: [comment] });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/book/' + id + '/chapter/' + chapter);
    await page.getByRole('button', { name: /^Discuss(\s|$)/ }).click();
    const drawer = page.getByRole('dialog', { name: /Discussion/i });
    await expect(drawer.getByText(comment.content, { exact: true })).toBeVisible();
    const signIn = drawer.getByRole('button', { name: 'Sign in to join the discussion' });
    await expect(signIn).toBeVisible({ timeout: 2500 });
    await expect(drawer.getByRole('textbox', { name: 'Your comment' })).toHaveCount(0);
    await signIn.click();
    await expect(page.getByRole('heading', { name: 'Welcome back', exact: true })).toBeVisible();
    await page.getByLabel('Email Address', { exact: true }).fill('reader@example.test');
    await page.getByLabel('Password', { exact: true }).fill('FixturePassword1!');
    await page.getByRole('button', { name: /^sign in$/i }).click();
    await expect(page).toHaveURL('/book/' + id + '/chapter/' + chapter + '?discussion=all');
    await expect(drawer.getByRole('textbox', { name: 'Your comment' })).toBeVisible();
    expect(posted).toBe(0);
});
