import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'Asia/Kolkata' });

test('Continue reading chooses the latest story with mixed server and device timestamps', async ({ page }) => {
    const base = { coverUrl: '', author: { id: 'writer', name: 'Fixture Writer', avatarUrl: '' }, genres: [],
        readingStatus: 'Ongoing', ageRating: 'ALL_AGES', addedDate: '2026-12-01T08:00:00Z',
        chapters: [{ id: 'first', title: 'The opening', status: 'published' }] };
    const online = { ...base, id: 'last-online', title: 'Last read online' };
    const local = { ...base, id: 'earlier-device', title: 'An earlier device read' };
    const progress = { overallProgress: 35, lastReadChapterIndex: 0, lastReadChapterId: 'first',
        lastReadScrollPosition: 400, chapters: { first: { progress: 35, scrollPosition: 400 } } };
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'library-recency-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'fixture-reader', username: 'Test Reader', avatarUrl: '',
            library: [{ id: 'all', name: 'All books', books: [local, online] }],
            writtenBooks: [], following: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/reading/progress') return route.fulfill({ json: {
            [local.id]: { ...progress, lastReadTimestamp: '2026-12-04T09:00:00Z' },
            [online.id]: { ...progress, lastReadTimestamp: '2026-12-04T09:10:00' },
        } });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/library');
    const resume = page.getByRole('region', { name: 'Continue reading' });
    await expect(resume.getByRole('heading', { name: online.title })).toBeVisible({ timeout: 2500 });
    await expect(page.getByRole('heading', { name: local.title })).toBeVisible();
});
