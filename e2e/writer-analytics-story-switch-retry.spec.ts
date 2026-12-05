import { expect, test } from '@playwright/test';

test('writer statistics stay visible when the story selector retries its own lookup', async ({ page }) => {
    const first = { bookId: 'selected-analytics-story', title: 'A selected story' };
    const second = { bookId: 'another-analytics-story', title: 'Another story to compare' };
    const analytics = (stories: typeof first[]) => ({
        summary: { uniqueReaders: 48, views: 73, completedReaders: 16, completionRate: 33,
            returningReaders: 22, averageCompletion: 57, likes: 12, comments: 3 },
        stories, chapterFunnel: [], dailyTrend: [], referrers: [], releaseMarkers: [],
    });
    let selectorReady = false;
    let selectorRequests = 0;
    let chartRequests = 0;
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
            if (url.searchParams.has('bookId')) { chartRequests++; return route.fulfill({ json: analytics([first]) }); }
            selectorRequests++;
            if (!selectorReady) return route.fulfill({ status: 503, json: { message: 'The story list is unavailable.' } });
            return route.fulfill({ json: analytics([first, second]) });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/write/analytics?book=' + first.bookId);
    const metrics = page.getByRole('region', { name: 'Analytics summary' });
    await expect(metrics.getByText('48', { exact: true })).toBeVisible();
    const retry = page.getByRole('button', { name: 'Retry story list' });
    await expect(retry).toBeVisible({ timeout: 2500 });
    const chartsBeforeRetry = chartRequests;
    const selectorBeforeRetry = selectorRequests;
    selectorReady = true;
    await retry.click();
    const picker = page.getByRole('combobox', { name: 'Story', exact: true });
    await expect(picker.getByRole('option', { name: second.title })).toBeAttached();
    await expect(picker).toHaveValue(first.bookId);
    await expect(metrics.getByText('48', { exact: true })).toBeVisible();
    expect(chartRequests).toBe(chartsBeforeRetry);
    expect(selectorRequests).toBe(selectorBeforeRetry + 1);
});
