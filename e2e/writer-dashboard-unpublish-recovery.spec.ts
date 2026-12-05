import { expect, test } from '@playwright/test';

test('a failed withdrawal from the Writer Studio list stays actionable inside its confirmation', async ({ page }) => {
    const id = 'draft-retry-story';
    const author = { id: 'draft-retry-writer', name: 'Fixture Writer' };
    let status = 'published';
    let attempts = 0;
    const account = () => ({
        id: author.id, username: author.name, library: [], following: [], hasSeenWritingDemo: true,
        writtenBooks: [{ id, title: 'The late release', author, genres: [], tags: [], publicationStatus: status,
            chapters: [{ id: 'one', title: 'Chapter one', status, wordCount: 100, viewCount: 0, likesCount: 0, commentCount: 0 }] }],
    });
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'draft-return-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: account() });
        if (path === '/api/books/' + id + '/status') {
            expect(route.request().method()).toBe('PATCH');
            expect(route.request().postDataJSON()).toEqual({ status: 'draft' });
            if (++attempts < 3) return route.fulfill({ status: 503, json: { message: 'The story is still public. Try again.' } });
            status = 'draft';
            return route.fulfill({ json: account() });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/write?view=stories');
    const dialog = page.getByRole('alertdialog', { name: 'Unpublish story?' });
    const open = async () => {
        await page.getByLabel('Actions for The late release').click();
        await page.getByRole('button', { name: 'Return to draft', exact: true }).click();
        await expect(dialog).toBeVisible();
    };
    const confirm = dialog.getByRole('button', { name: 'Unpublish story', exact: true });
    await open();
    await confirm.click();
    await expect(dialog.getByRole('alert')).toHaveText('The story is still public. Try again.', { timeout: 2500 });
    await expect(confirm).toBeEnabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await open();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await confirm.click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Return to draft', exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'The late release', exact: true })).toBeVisible();
    expect(attempts).toBe(3);
});
