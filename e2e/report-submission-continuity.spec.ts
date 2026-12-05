import { expect, test } from '@playwright/test';

test('an in-flight story report keeps its place until a receipt arrives', async ({ page }) => {
    const book = { id: 'report-continuity-fixture', title: 'A reviewable story', summary: 'Fixture only.',
        coverUrl: '', author: { id: 'story-writer', name: 'Fixture Writer', avatarUrl: '' }, genres: [], tags: [],
        chapters: [], ageRating: 'ALL_AGES', publicationStatus: 'published', readingStatus: 'Ongoing',
        rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0 };
    let requests = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'report-continuity-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'report-reader', username: 'Fixture Reader', library: [], following: [], writtenBooks: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
        if (path === '/api/reports') {
            expect(route.request().method()).toBe('POST');
            requests++;
            expect(route.request().postDataJSON()).toEqual({
                targetType: 'BOOK', targetId: book.id, category: 'SPAM', description: 'Fixture report',
            });
            await gate;
            return route.fulfill({ json: { ticketNumber: 'TEST-321' } });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    try {
        await page.goto('/book/' + book.id);
        await page.getByRole('button', { name: 'Report this book' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('radio', { name: /^Spam or scam/ }).check();
        await dialog.getByRole('textbox', { name: /Additional context/ }).fill('Fixture report');
        await dialog.getByRole('button', { name: 'Submit report' }).click();
        await expect.poll(() => requests).toBe(1);
        await expect(dialog.getByRole('button', { name: 'Close report form' })).toBeDisabled({ timeout: 2500 });
        await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
        await page.keyboard.press('Escape');
        await page.locator('.report-modal-backdrop').click({ position: { x: 2, y: 2 } });
        await expect(dialog).toBeVisible();
        release();
        await expect(dialog.getByText('TEST-321', { exact: true })).toBeVisible();
        await dialog.getByRole('button', { name: 'Done' }).click();
        await expect(dialog).toBeHidden();
        expect(requests).toBe(1);
    } finally {
        release();
    }
});
