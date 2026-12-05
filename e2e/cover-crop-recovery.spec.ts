import { expect, test } from '@playwright/test';

test('an unreadable image explains what happened and returns to the cover picker', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'cover-recovery-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    let uploadRequests = 0;
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'cover-recovery-writer', username: 'Fixture Writer', following: [], writtenBooks: [], library: [], hasSeenWritingDemo: true,
        } });
        if (path.includes('upload') || path.includes('imagekit')) uploadRequests++;
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/write/book/create');
    const title = page.getByLabel('Story title');
    await title.fill('A cover that can recover');
    const choose = page.getByRole('button', { name: 'Choose image for Story cover (optional)' });
    const selected = page.waitForEvent('filechooser');
    await choose.click();
    await (await selected).setFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
    const crop = page.getByRole('dialog', { name: /^Crop Story cover/ });
    await expect(crop.getByRole('alert')).toHaveText('This image couldn’t be opened. Choose another file.', { timeout: 2500 });
    await expect(crop.getByText('Loading image…')).toHaveCount(0);
    await expect(crop.getByRole('button', { name: 'Use cropped image' })).toBeDisabled();
    await crop.getByRole('button', { name: 'Back to image picker' }).click();
    await expect(crop).toBeHidden();
    await expect(choose).toBeFocused();
    await expect(title).toHaveValue('A cover that can recover');
    expect(uploadRequests).toBe(0);
});
