import { expect, test } from '@playwright/test';

test('one failed follow keeps the connection list and other rows available', async ({ page }) => {
    const owner = { id: 'connections-writer', username: 'The Orchard Writer', avatarUrl: '', followersCount: 2 };
    const first = { id: 'reader-one', name: 'First reader', avatarUrl: '', isFollowing: false };
    const second = { id: 'reader-two', name: 'Second reader', avatarUrl: '', isFollowing: false };
    let attempts = 0;
    let listRequests = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'connections-follow-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'fixture-reader', username: 'Test Reader', library: [], writtenBooks: [], following: [],
        } });
        if (path === '/api/users/' + owner.id + '/profile') return route.fulfill({ json: owner });
        if (path === '/api/users/' + owner.id + '/followers') { listRequests++; return route.fulfill({ json: [first, second] }); }
        if (path === '/api/users/' + first.id + '/follow' && route.request().method() === 'POST') {
            if (++attempts === 1) return route.fulfill({ status: 503, json: { message: 'Follow request could not finish.' } });
            return route.fulfill({ json: { ...first, isFollowing: true } });
        }
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/author/' + owner.id);
    await page.getByRole('button', { name: '2 Followers', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Followers' });
    const firstRow = dialog.locator('.ww-connection-row').filter({ hasText: first.name });
    const secondRow = dialog.locator('.ww-connection-row').filter({ hasText: second.name });
    await firstRow.getByRole('button', { name: 'Follow', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Follow request could not finish.');
    await expect(secondRow.getByRole('heading', { name: second.name })).toBeVisible({ timeout: 2500 });
    await firstRow.getByRole('button', { name: 'Follow', exact: true }).click();
    await expect(firstRow.getByRole('button', { name: 'Following', exact: true })).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    expect(listRequests).toBe(1);
    expect(attempts).toBe(2);
});

test('unfollowing on the signed-in profile removes that writer and updates Following immediately', async ({ page }) => {
    const viewer = { id: 'following-viewer', username: 'Fixture Reader', avatarUrl: '', library: [], writtenBooks: [],
        following: ['following-writer'], followingCount: 1, followersCount: 0 };
    const writer = { id: 'following-writer', name: 'A followed writer', avatarUrl: '', isFollowing: true };
    let called = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'connections-unfollow-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: viewer });
        if (path === '/api/users/' + viewer.id + '/following') return route.fulfill({ json: called ? [] : [writer] });
        if (path === '/api/users/' + writer.id + '/unfollow' && route.request().method() === 'POST') {
            called++;
            return route.fulfill({ json: { ...writer, isFollowing: false } });
        }
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/profile');
    await page.getByRole('button', { name: '1 Following', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Following', exact: true });
    await dialog.locator('.ww-connection-row').filter({ hasText: writer.name }).getByRole('button', { name: 'Following', exact: true }).click();
    await expect(dialog.getByText('No writers followed yet.', { exact: false })).toBeVisible({ timeout: 2500 });
    await expect(dialog.getByRole('heading', { name: writer.name })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Close connections' }).click();
    await expect(page.getByRole('button', { name: '0 Following', exact: true })).toBeVisible();
    expect(called).toBe(1);
});

test('following from a public author profile updates the signed-in reader’s profile on navigation', async ({ page }) => {
    const viewer = { id: 'cross-view-viewer', username: 'Fixture Reader', avatarUrl: '', library: [], writtenBooks: [],
        following: [], followingCount: 0 };
    const writer = { id: 'cross-view-writer', username: 'A writer worth following', avatarUrl: '', followersCount: 6 };
    let called = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'cross-view-follow-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: viewer });
        if (path === '/api/users/' + writer.id + '/profile') return route.fulfill({ json: writer });
        if (path === '/api/users/' + writer.id + '/follow' && route.request().method() === 'POST') {
            called++;
            return route.fulfill({ json: { ...writer, followersCount: 7, isFollowing: true } });
        }
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/author/' + writer.id);
    await page.getByRole('button', { name: 'Follow', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Following', exact: true })).toBeVisible();
    await page.evaluate(() => { location.hash = '/profile'; });
    await expect(page.getByRole('button', { name: '1 Following', exact: true })).toBeVisible({ timeout: 2500 });
    expect(called).toBe(1);
});
