import { expect, test, type Page } from '@playwright/test';

const recent = { id: 'rest-notification', message: 'This alert was already in the inbox', type: 'SYSTEM_UPDATE',
    entityType: 'SYSTEM', entityId: 'system', read: false, createdAt: '2026-12-04T12:00:00Z', metadata: {} };
const streamed = { ...recent, id: 'next-live-notification', message: 'One new notification arrived' };

async function installNotificationStream(page: Page) {
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'notification-live-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
        class TestEventSource extends EventTarget {
            constructor() {
                super();
                Object.assign(window, { emitNotification: (notification: unknown) => {
                    this.dispatchEvent(new MessageEvent('notification', { data: JSON.stringify(notification) }));
                } });
            }
            close() {}
        }
        Object.defineProperty(window, 'EventSource', { value: TestEventSource });
    });
}

test('replayed live notifications do not duplicate rows or the unread badge', async ({ page }) => {
    const viewer = { id: 'notification-live-reader', username: 'Fixture Reader', avatarUrl: '',
        library: [], writtenBooks: [], following: [] };
    await installNotificationStream(page);
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: viewer });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: { count: 1 } });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [recent], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/notifications');
    const inbox = page.locator('.ww-notification-list');
    await expect(inbox.getByText(recent.message, { exact: true })).toBeVisible();
    await expect(page.getByText('1 unread', { exact: true })).toBeVisible();
    await page.evaluate(({ recent, streamed }) => {
        const emit = (window as Window & { emitNotification: (n: unknown) => void }).emitNotification;
        emit(recent);
        emit(streamed);
        emit(streamed);
    }, { recent, streamed });
    await expect(page.getByText('2 unread', { exact: true })).toBeVisible({ timeout: 2500 });
    await expect(inbox.getByText(recent.message, { exact: true })).toHaveCount(1);
    await expect(inbox.getByText(streamed.message, { exact: true })).toHaveCount(1);
});


test('new live notifications survive an older first-page response', async ({ page }) => {
    await installNotificationStream(page);
    const viewer = { id: 'notification-delay-reader', username: 'Fixture Reader', avatarUrl: '',
        library: [], writtenBooks: [], following: [] };
    let requested = false;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: viewer });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: { count: 1 } });
        if (path === '/api/notifications') {
            requested = true;
            await pending;
            return route.fulfill({ json: { notifications: [recent], hasNext: false } });
        }
        return route.fulfill({ json: [] });
    });

    try {
        await page.goto('/notifications');
        await expect.poll(() => requested).toBe(true);
        await page.waitForFunction(() => 'emitNotification' in window);
        await page.evaluate(notice => {
            (window as Window & { emitNotification: (n: unknown) => void }).emitNotification(notice);
        }, streamed);
        const inbox = page.locator('.ww-notification-list');
        await expect(inbox.getByText(streamed.message, { exact: true })).toBeVisible();
        release();
        await expect(inbox.getByText(recent.message, { exact: true })).toBeVisible();
        await expect(inbox.getByText(streamed.message, { exact: true })).toHaveCount(1, { timeout: 2500 });
    } finally {
        release();
    }
});

test('failed mark-all restores the unread badge when refreshing the count also fails', async ({ page }) => {
    await installNotificationStream(page);
    const viewer = { id: 'notification-read-failure', username: 'Fixture Reader', avatarUrl: '',
        library: [], writtenBooks: [], following: [] };
    let countsRequested = 0;
    let markAttempts = 0;
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: viewer });
        if (path === '/api/notifications/unread-count') {
            if (++countsRequested === 1) return route.fulfill({ json: { count: 4 } });
            return route.fulfill({ status: 503, json: { message: 'Count unavailable' } });
        }
        if (path === '/api/notifications/read-all') {
            if (++markAttempts === 1) return route.fulfill({ status: 503, json: { message: 'Marking unavailable' } });
            return route.fulfill({ json: { success: true } });
        }
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [recent], hasNext: true } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/notifications');
    await expect(page.getByText('4 unread', { exact: true })).toBeVisible();
    const mark = page.getByRole('button', { name: 'Mark all read', exact: true });
    await mark.click();
    await expect(page.getByRole('alert')).toContainText('Notifications could not be marked as read.');
    await expect(page.getByText('4 unread', { exact: true })).toBeVisible({ timeout: 2500 });
    await page.getByRole('tab', { name: 'Unread', exact: true }).click();
    await expect(page.getByText(recent.message, { exact: true })).toBeVisible();
    await mark.click();
    await expect(page.getByRole('button', { name: 'All read', exact: true })).toBeDisabled();
    expect(markAttempts).toBe(2);
});

test('opening a live notification marks it read while dismissing a toast does not', async ({ page }) => {
    await installNotificationStream(page);
    const viewer = { id: 'notification-toast-reader', username: 'Fixture Reader', avatarUrl: '',
        library: [], writtenBooks: [], following: [] };
    const readIds: string[] = [];
    const dismissed = { ...streamed, id: 'dismissed-live-event', message: 'A notification to dismiss' };
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: viewer });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: { count: 0 } });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        if (path.startsWith('/api/notifications/') && path.endsWith('/read')) {
            readIds.push(path.split('/').at(-2)!);
            return route.fulfill({ json: { success: true } });
        }
        return route.fulfill({ json: [] });
    });

    const loaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/notifications');
    await page.goto('/notifications');
    await loaded;
    await page.waitForFunction(() => 'emitNotification' in window);
    const emit = (notice: typeof streamed) => page.evaluate(n => {
        (window as Window & { emitNotification: (notification: unknown) => void }).emitNotification(n);
    }, notice);

    await emit(dismissed);
    await page.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
    await expect(page.getByText('1 unread', { exact: true })).toBeVisible();
    expect(readIds).toEqual([]);

    await emit(streamed);
    await page.getByRole('button', { name: 'Open notification: ' + streamed.message, exact: true }).click();
    await expect.poll(() => readIds, { timeout: 2500 }).toEqual([streamed.id]);
    await expect(page.getByText('1 unread', { exact: true })).toBeVisible();
});
