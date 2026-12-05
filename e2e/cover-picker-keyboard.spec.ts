import { expect, test } from '@playwright/test';

test('the story cover picker can be opened and retried with the keyboard', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'cover-picker-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'cover-picker-writer', username: 'Fixture Writer', following: [], writtenBooks: [], library: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/write/book/create');
    const title = page.getByLabel('Story title');
    await title.fill('A keyboard-first manuscript');
    const choose = page.getByRole('button', { name: 'Choose image for Story cover (optional)' });
    await expect(choose).toBeVisible({ timeout: 2500 });
    await choose.focus();
    const first = page.waitForEvent('filechooser');
    await page.keyboard.press('Enter');
    await (await first).setFiles({ name: 'wrong.txt', mimeType: 'text/plain', buffer: Buffer.from('fixture') });
    await expect(page.getByRole('alert').filter({ hasText: 'Choose a JPG, PNG, or WEBP image.' })).toBeVisible();
    await expect(title).toHaveValue('A keyboard-first manuscript');
    await choose.focus();
    const second = page.waitForEvent('filechooser');
    await page.keyboard.press('Space');
    expect((await second).isMultiple()).toBe(false);
});
