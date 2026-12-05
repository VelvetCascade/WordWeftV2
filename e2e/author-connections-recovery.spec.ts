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
