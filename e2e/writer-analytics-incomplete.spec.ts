import { expect, test } from '@playwright/test';

test('an incomplete analytics response can be retried without crashing Writer Studio', async ({ page }) => {
    const first = { bookId: 'selected-analytics-story', title: 'A selected story' };
    const analytics = (views: number) => ({
        summary: { uniqueReaders: 48, views, completedReaders: 16, completionRate: 33,
            returningReaders: 22, averageCompletion: 57, likes: 12, comments: 3 },
        stories: [first], chapterFunnel: [], dailyTrend: [], referrers: [], releaseMarkers: [],
    });
    let healthy = false;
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
            return route.fulfill({ json: healthy ? analytics(119) : { ...analytics(73), dailyTrend: null } });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/write/analytics');
    await expect(page.getByRole('heading', { name: 'Story statistics', exact: true })).toBeVisible();
    const error = page.getByRole('alert').filter({ hasText: 'The analytics response was incomplete.' });
    await expect(error).toBeVisible({ timeout: 2500 });
    await expect(page.getByRole('region', { name: 'Analytics summary' })).toHaveCount(0);
    healthy = true;
    await error.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('region', { name: 'Analytics summary' }).getByText('119', { exact: true })).toBeVisible();
    await expect(error).toHaveCount(0);
});
