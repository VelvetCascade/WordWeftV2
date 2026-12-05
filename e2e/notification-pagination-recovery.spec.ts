import { expect, test } from '@playwright/test';

test('notification retry fetches the failed page instead of resetting or skipping it', async ({ page }) => {
    const viewer = { id: 'notification-retry-reader', username: 'Fixture Reader', avatarUrl: '', library: [], writtenBooks: [], following: [] };
    const pages: number[] = [];
    let allowEarlier = false;
    const note = (id: string, message: string) => ({
        id, message, type: 'SYSTEM_UPDATE', read: false, createdAt: '2026-12-04T12:00:00Z',
    });
    const recent = note('recent-notification', 'A recent chapter announcement');
    const older = note('older-notification', 'A reply you have not seen yet');
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'notification-pagination-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
        if (url.pathname === '/api/users/me') return route.fulfill({ json: viewer });
        if (url.pathname === '/api/notifications/unread-count') return route.fulfill({ json: { count: 2 } });
        if (url.pathname === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (url.pathname === '/api/notifications') {
            const index = Number(url.searchParams.get('page'));
            pages.push(index);
            if (index === 1 && !allowEarlier) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
            return route.fulfill({ json: { notifications: index === 0 ? [recent] : [recent, older], hasNext: index === 0 } });
        }
        return route.fulfill({ json: [] });
    });

    await page.goto('/notifications');
    await expect(page.getByText(recent.message, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Load more', exact: true }).click();
    const error = page.getByRole('alert');
    await expect(error.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByText(recent.message, { exact: true })).toBeVisible();
    allowEarlier = true;
    await error.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText(older.message, { exact: true })).toBeVisible({ timeout: 2500 });
    await expect(page.getByText(recent.message, { exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Load more', exact: true })).toHaveCount(0);
    expect(pages).toEqual([0, 1, 1]);
});

test('a filter with no matches on the first notification page can still find older ones', async ({ page }) => {
    const viewer = { id: 'notification-filter-reader', username: 'Fixture Reader', avatarUrl: '', library: [], writtenBooks: [], following: [] };
    let laterRequests = 0;
    const recent = { id: 'system-only', message: 'A recent system message', type: 'SYSTEM_UPDATE', read: true, createdAt: '2026-12-04T12:00:00Z' };
    const older = { ...recent, id: 'older-chapter', message: 'An earlier chapter release', type: 'AUTHOR_NEW_CHAPTER' };
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'notification-filter-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
        if (url.pathname === '/api/users/me') return route.fulfill({ json: viewer });
        if (url.pathname === '/api/notifications/unread-count') return route.fulfill({ json: { count: 0 } });
        if (url.pathname === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (url.pathname === '/api/notifications') {
            const index = Number(url.searchParams.get('page'));
            if (index > 0) laterRequests++;
            return route.fulfill({ json: { notifications: index === 0 ? [recent] : [older], hasNext: index === 0 } });
        }
        return route.fulfill({ json: [] });
    });

    await page.goto('/notifications');
    await expect(page.getByText(recent.message, { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Stories', exact: true }).click();
    await expect(page.getByText('No matches in the notifications loaded so far.', { exact: true })).toBeVisible({ timeout: 2500 });
    await page.getByRole('button', { name: 'Load earlier notifications', exact: true }).click();
    await expect(page.getByText(older.message, { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Stories', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText(recent.message, { exact: true })).toHaveCount(0);
    expect(laterRequests).toBe(1);
});
