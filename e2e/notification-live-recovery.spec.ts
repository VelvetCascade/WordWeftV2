import { expect, test } from '@playwright/test';

const recent = { id: 'rest-notification', message: 'This alert was already in the inbox', type: 'SYSTEM_UPDATE',
    entityType: 'SYSTEM', entityId: 'system', read: false, createdAt: '2026-12-04T12:00:00Z', metadata: {} };
const streamed = { ...recent, id: 'next-live-notification', message: 'One new notification arrived' };

test('replayed live notifications do not duplicate rows or the unread badge', async ({ page }) => {
    const viewer = { id: 'notification-live-reader', username: 'Fixture Reader', avatarUrl: '',
        library: [], writtenBooks: [], following: [] };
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
