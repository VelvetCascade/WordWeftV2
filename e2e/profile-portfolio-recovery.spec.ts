import { expect, test } from '@playwright/test';

test('the signed-in portfolio distinguishes an unavailable list from no published work', async ({ page }) => {
    let healthy = false;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const reader = { id: 'portfolio-viewer', username: 'Fixture Writer', avatarUrl: '', library: [], writtenBooks: [],
        following: [], followingCount: 0 };
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'profile-portfolio-fixture');
        localStorage.setItem('ww_userRole', 'writer');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: reader });
        if (path === '/api/books/author/' + reader.id) {
            if (!healthy) {
                await pending;
                return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
            }
            return route.fulfill({ json: [] });
        }
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    try {
        await page.goto('/profile');
        const portfolio = page.getByRole('region', { name: 'Your published work' });
        const empty = portfolio.getByText('Your portfolio is ready for its first story.');
        await expect(portfolio.getByRole('status').filter({ hasText: 'Loading your published stories' })).toBeVisible({ timeout: 2500 });
        await expect(empty).toHaveCount(0);
        release();
        const error = page.getByRole('alert').filter({ hasText: 'Your published stories could not be loaded.' });
        await expect(error.getByRole('button', { name: 'Retry' })).toBeVisible();
        await expect(empty).toHaveCount(0);
        healthy = true;
        await error.getByRole('button', { name: 'Retry' }).click();
        await expect(empty).toBeVisible();
        await expect(error).toHaveCount(0);
    } finally {
        release();
    }
});
