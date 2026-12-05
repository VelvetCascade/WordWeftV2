import { expect, test } from '@playwright/test';

test('an unreadable Hook Feed response can retry without reopening the screen', async ({ page }) => {
    let ready = false;
    let calls = 0;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/discovery/hooks') {
            calls++;
            return route.fulfill({ json: {
                items: ready ? [{
                    bookId: 'hook-incomplete-book', chapterId: 'opening', title: 'An opening worth retrying',
                    chapterTitle: 'Opening', authorId: 'writer', authorName: 'Fixture Writer', coverUrl: '',
                    genres: ['Mystery'], matchedGenres: [], likesCount: 0, liked: false, readingMinutes: 1, excerpt: 'The story begins.',
                }] : null, tasteGenres: [], personalized: false,
            } });
        }
        return route.fulfill({ json: [] });
    });
    await page.goto('/hooks');
    const alert = page.getByRole('alert').filter({ hasText: 'The openings response was incomplete.' });
    await expect(alert).toBeVisible({ timeout: 2500 });
    await expect(page.getByRole('heading', { name: 'Find your next read.' })).toBeVisible();
    ready = true;
    const before = calls;
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'An opening worth retrying' })).toBeVisible();
    await expect(alert).toHaveCount(0);
    expect(calls).toBe(before + 1);
});
