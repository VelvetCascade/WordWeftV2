import { expect, test } from '@playwright/test';

test('clearing the last preferred genre can switch Hook Feed to an unfiltered mix', async ({ page }) => {
    let writes = 0;
    const requestedGenres: Array<string | null> = [];
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'hook-taste-save-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const path = url.pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'hook-taste-reader', username: 'Fixture Reader', library: [], following: [], writtenBooks: [],
            favoriteGenres: ['Mystery'], hasSeenWritingDemo: true,
        } });
        if (path === '/api/books/genres') return route.fulfill({ json: ['Mystery', 'Adventure'] });
        if (path === '/api/discovery/hooks') {
            requestedGenres.push(url.searchParams.get('genres'));
            return route.fulfill({ json: { items: [{
                bookId: 'hook-taste-book', chapterId: 'opening', title: 'A mystery opening', chapterTitle: 'Opening',
                authorId: 'writer', authorName: 'Fixture Writer', coverUrl: '', genres: ['Mystery'], matchedGenres: url.searchParams.has('genres') ? ['Mystery'] : [],
                likesCount: 0, liked: false, readingMinutes: 1, excerpt: 'A mystery began.',
            }], tasteGenres: ['Mystery'], personalized: true } });
        }
        if (path === '/api/discovery/taste') {
            expect(route.request().method()).toBe('PUT');
            expect(route.request().postDataJSON()).toEqual({ favoriteGenres: [] });
            writes++;
            return route.fulfill({ json: { favoriteGenres: [] } });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/hooks');
    await expect(page.getByRole('heading', { name: 'A mystery opening' })).toBeVisible();
    await page.getByRole('button', { name: 'Tune my feed' }).click();
    const dialog = page.getByRole('dialog', { name: 'Choose genres' });
    await dialog.getByRole('button', { name: 'Remove Mystery', exact: true }).click();
    const save = dialog.getByRole('button', { name: 'Save my taste' });
    await expect(save).toBeEnabled({ timeout: 2500 });
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: 'A mystery opening' })).toBeVisible();
    await expect.poll(() => requestedGenres.at(-1)).toBeNull();
    expect(writes).toBe(1);
    await page.getByRole('button', { name: 'Tune my feed' }).click();
    await expect(dialog.getByRole('button', { name: 'Mystery', exact: true })).toHaveAttribute('aria-pressed', 'false');
});
