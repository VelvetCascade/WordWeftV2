import { expect, test } from '@playwright/test';

test('a cover crop can be repositioned and resized without dragging', async ({ page }) => {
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
    await expect(canvas).toBeVisible({ timeout: 2500 });
    const frame = canvas.locator('.crop-selection-frame');
    const geometry = () => frame.evaluate((element: HTMLElement) => ({
        x: parseFloat(element.style.left), width: parseFloat(element.style.width),
        height: parseFloat(element.style.height),
    }));
    const initial = await geometry();
    await canvas.press('ArrowRight');
    const moved = await geometry();
    expect(moved.x).toBeGreaterThan(initial.x);
    expect(moved.width).toBeCloseTo(initial.width);
    await canvas.press('Shift+ArrowLeft');
    const movedBack = await geometry();
    expect(movedBack.x).toBeLessThan(initial.x);
    await canvas.press('Minus');
    const reduced = await geometry();
    expect(reduced.width).toBeLessThan(movedBack.width);
    expect(reduced.width / reduced.height).toBeCloseTo(2 / 3, 1);
    await canvas.press('Equal');
    await expect.poll(async () => (await geometry()).width).toBeGreaterThan(reduced.width);
    await expect(canvas).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
});
