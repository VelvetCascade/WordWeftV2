import { expect, test } from '@playwright/test';

test('dragging a zoomed cover crop follows the pointer distance', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'cover-crop-keyboard-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'crop-keyboard-writer', username: 'Fixture Writer', following: [], writtenBooks: [], library: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/write/book/create');
    const png = Buffer.from(await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 320; canvas.height = 240;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = 'navy'; ctx.fillRect(0, 0, 320, 240);
        ctx.fillStyle = 'gold'; ctx.fillRect(110, 30, 150, 120);
        return canvas.toDataURL('image/png').split(',')[1];
    }), 'base64');
    const selected = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Choose image for Story cover (optional)' }).click();
    await (await selected).setFiles({ name: 'crop-fixture.png', mimeType: 'image/png', buffer: png });
    const dialog = page.getByRole('dialog', { name: /^Crop Story cover/ });

    const canvas = dialog.getByRole('group', { name: 'Crop selection' });
    await expect(canvas).toBeVisible();
    const frame = canvas.locator('.crop-selection-frame');
    await dialog.getByRole('slider', { name: 'Zoom level' }).fill('1.5');
    await expect(dialog.getByText('150%', { exact: true })).toBeVisible();
    const box = (await frame.boundingBox())!;
    const readOffset = () => frame.evaluate((element: HTMLElement) => parseFloat(element.style.left));
    const before = await readOffset();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 24, y, { steps: 4 });
    await page.mouse.up();
    const moved = (await readOffset()) - before;
    expect(moved).toBeGreaterThan(15);
    expect(moved).toBeLessThan(17);
});
