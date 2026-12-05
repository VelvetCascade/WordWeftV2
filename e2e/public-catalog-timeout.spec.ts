import { expect, test } from '@playwright/test';

test('a stalled public collection page offers a retry and keeps its previous-page route', async ({ page }) => {
    let allowPage = false;
    let requests = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.clock.install();
    await page.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
        if (url.pathname === '/api/public/seo/catalog') {
            expect(url.searchParams.get('genre')).toBe('Mystery');
            expect(url.searchParams.get('page')).toBe('2');
            requests++;
            if (!allowPage) await gate;
            return route.fulfill({ json: { hasMore: false, books: [{
                id: 'timeout-mystery', title: 'A mystery worth waiting for', author: { id: 'writer', name: 'Fixture Writer' },
            }] } }).catch(() => {});
        }
        return route.fulfill({ json: [] });
    });
    try {
        await page.goto('/genre/Mystery?page=2');
        await expect.poll(() => requests).toBeGreaterThan(0);
        await expect(page.getByText('Loading stories…', { exact: true })).toBeVisible();
        await page.clock.fastForward(8050);
        const error = page.getByRole('alert').filter({ hasText: 'Stories couldn’t be loaded.' });
        await expect(error).toBeVisible({ timeout: 2500 });
        await expect(error.getByRole('link', { name: 'Previous page' })).toHaveAttribute('href', '/genre/Mystery');
        allowPage = true;
        const beforeRetry = requests;
        await error.getByRole('button', { name: 'Try again' }).click();
        await expect(page.getByRole('link', { name: 'A mystery worth waiting for', exact: true })).toBeVisible();
        await expect(page).toHaveURL('/genre/Mystery?page=2');
        expect(requests).toBe(beforeRetry + 1);
    } finally {
        release();
    }
});
