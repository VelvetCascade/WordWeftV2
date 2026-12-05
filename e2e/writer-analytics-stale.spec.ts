import { expect, test } from '@playwright/test';

test('statistics show when a failed refresh leaves older numbers on screen', async ({ page }) => {
    const first = { bookId: 'selected-analytics-story', title: 'A selected story' };
    const analytics = (views: number) => ({
        summary: { uniqueReaders: 48, views, completedReaders: 16, completionRate: 33,
            returningReaders: 22, averageCompletion: 57, likes: 12, comments: 3 },
        stories: [first], chapterFunnel: [], dailyTrend: [], referrers: [], releaseMarkers: [],
    });
    let phase: 'first' | 'fail' | 'fresh' = 'first';
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'writer-analytics-story-switch-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const path = url.pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'writer-analytics-mock', username: 'Fixture Writer', library: [], writtenBooks: [], following: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/writer/analytics') {
            if (phase === 'fail') return route.fulfill({ status: 503, json: { message: 'Temporary analytics failure.' } });
            return route.fulfill({ json: analytics(phase === 'first' ? 73 : 119) });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/write/analytics');
    const metrics = page.getByRole('region', { name: 'Analytics summary' });
    await expect(metrics.getByText('73', { exact: true })).toBeVisible();
    phase = 'fail';
    await page.getByRole('button', { name: 'Refresh statistics' }).click();
    const error = page.getByRole('alert').filter({ hasText: 'Temporary analytics failure.' });
    await expect(error).toBeVisible();
    await expect(error).toContainText('Showing statistics from the last successful refresh.', { timeout: 2500 });
    await expect(metrics.getByText('73', { exact: true })).toBeVisible();
    phase = 'fresh';
    await error.getByRole('button', { name: 'Try again' }).click();
    await expect(metrics.getByText('119', { exact: true })).toBeVisible();
    await expect(error).toHaveCount(0);
    await expect(page.getByText(/^Last updated/)).toBeVisible();
});
