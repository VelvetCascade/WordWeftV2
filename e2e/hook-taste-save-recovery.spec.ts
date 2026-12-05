import { expect, test } from '@playwright/test';

test('a failed Hook Feed taste save keeps the draft and does not display a feed reload error', async ({ page }) => {
    let writes = 0;
    let feeds = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'hook-taste-save-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'hook-taste-reader', username: 'Fixture Reader', library: [], following: [], writtenBooks: [],
            favoriteGenres: ['Mystery'], hasSeenWritingDemo: true,
        } });
        if (path === '/api/books/genres') return route.fulfill({ json: ['Mystery', 'Adventure'] });
        if (path === '/api/discovery/hooks') {
            feeds++;
            return route.fulfill({ json: { items: [{
                bookId: 'hook-taste-book', chapterId: 'opening', title: 'A mystery opening', chapterTitle: 'Opening',
                authorId: 'writer', authorName: 'Fixture Writer', coverUrl: '', genres: ['Mystery'], matchedGenres: ['Mystery'],
                likesCount: 0, liked: false, readingMinutes: 1, excerpt: 'A mystery began.',
            }], tasteGenres: ['Mystery'], personalized: true } });
        }
        if (path === '/api/discovery/taste') {
            expect(route.request().method()).toBe('PUT');
            expect(route.request().postDataJSON()).toEqual({ favoriteGenres: ['Mystery', 'Adventure'] });
            if (++writes === 1) return route.fulfill({ status: 503, json: { message: 'Taste choices could not be saved.' } });
            return route.fulfill({ json: { favoriteGenres: ['Mystery', 'Adventure'] } });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/hooks');
    await expect(page.getByRole('heading', { name: 'A mystery opening' })).toBeVisible();
    const before = feeds;
    await page.getByRole('button', { name: 'Tune my feed' }).click();
    const dialog = page.getByRole('dialog', { name: 'Choose genres' });
    await dialog.getByRole('button', { name: 'Adventure', exact: true }).click();
    const save = dialog.getByRole('button', { name: 'Save my taste' });
    await save.click();
    await expect(dialog.getByRole('alert')).toHaveText('Taste choices could not be saved.');
    await expect(page.locator('.wv-hook-error')).toHaveCount(0, { timeout: 2500 });
    await expect(dialog.getByRole('button', { name: 'Adventure', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(feeds).toBe(before);
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: 'A mystery opening' })).toBeVisible();
    expect(writes).toBe(2);
    expect(feeds).toBeGreaterThan(before);
});
