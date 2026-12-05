import { expect, test } from '@playwright/test';

test('a stalled progress request cannot keep the library loading indefinitely', async ({ page }) => {
    const book = { id: 'library-timeout-book', title: 'A waiting story', coverUrl: '',
        author: { id: 'writer', name: 'Fixture Writer', avatarUrl: '' }, genres: [], ageRating: 'ALL_AGES',
        readingStatus: 'Ongoing', chapters: [{ id: 'first', title: 'The opening', status: 'published' }] };
    let requests = 0;
    let allowResponse = false;
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'library-timeout-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.clock.install();
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'library-timeout-reader', username: 'Fixture Reader', following: [], writtenBooks: [], hasSeenWritingDemo: true,
            library: [{ id: 'all', name: 'All books', books: [book] }],
        } });
        if (path === '/api/reading/progress') {
            requests++;
            if (!allowResponse) await gate;
            return route.fulfill({ json: {} }).catch(() => {});
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    try {
        await page.goto('/library');
        const all = page.getByRole('button', { name: /^All stories/ });
        await all.click();
        await expect.poll(() => requests).toBeGreaterThan(0);
        await expect(page.getByText('Loading your reading place…')).toBeVisible();
        await page.clock.fastForward(8050);
        const alert = page.getByRole('alert').filter({ hasText: 'Your reading progress could not be loaded.' });
        await expect(alert).toBeVisible({ timeout: 2500 });
        await expect(page.getByRole('heading', { name: book.title })).toBeVisible();
        const beforeRetry = requests;
        allowResponse = true;
        await alert.getByRole('button', { name: 'Retry' }).click();
        await expect(alert).toHaveCount(0);
        await expect(page.getByRole('heading', { name: book.title })).toBeVisible();
        await expect(all).toHaveAttribute('aria-pressed', 'true');
        expect(requests).toBe(beforeRetry + 1);
    } finally {
        finish();
    }
});
