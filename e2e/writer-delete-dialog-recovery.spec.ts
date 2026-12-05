import { expect, test } from '@playwright/test';

for (const kind of ['chapter', 'story'] as const) {
    test(`a failed ${kind} deletion can be retried from its own confirmation`, async ({ page }) => {
        const writer = { id: 'delete-fixture-writer', name: 'Fixture Writer', avatarUrl: '' };
        const chapter = { id: 'delete-fixture-chapter', title: 'The old bridge', status: 'draft', wordCount: 20, viewCount: 0, likesCount: 0 };
        const book = { id: 'delete-fixture-story', title: 'Over the river', summary: '', description: '', coverUrl: '',
            tags: [], genres: [], author: writer, chapters: [chapter], readingStatus: 'Ongoing', publicationStatus: 'draft', ageRating: 'ALL_AGES' };
        const viewer = { id: writer.id, username: writer.name, avatarUrl: '', library: [], writtenBooks: [book],
            following: [], hasSeenWritingDemo: true };
        const deletePath = '/api/books/' + book.id + (kind === 'chapter' ? '/chapters/' + chapter.id : '');
        let attempts = 0;
        await page.addInitScript(() => {
            localStorage.setItem('wordweft_jwt', 'delete-dialog-recovery-fixture');
            localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
            localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
        });
        await page.route('**/api/**', route => {
            const path = new URL(route.request().url()).pathname;
            if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
            if (path === '/api/users/me') return route.fulfill({ json: viewer });
            if (path === deletePath && route.request().method() === 'DELETE') {
                if (++attempts === 1) return route.fulfill({ status: 503, json: { message: 'Nothing was deleted. Please retry.' } });
                return route.fulfill({ json: { ...viewer, writtenBooks: kind === 'chapter' ? [{ ...book, chapters: [] }] : [] } });
            }
            if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
            if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
            if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
            if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
            return route.fulfill({ json: [] });
        });

        const managePath = '/write/book/' + book.id + '/manage';
        await page.goto(managePath);
        if (kind === 'chapter') {
            await page.locator('summary[aria-label="Actions for The old bridge"]').click({ timeout: 4000 });
            await page.locator('button[title="Delete chapter"]').click({ timeout: 4000 });
        } else {
            await page.locator('summary[aria-label="Story actions"]').click({ timeout: 4000 });
            await page.getByRole('button', { name: 'Delete story', exact: true }).click();
        }
        const dialog = page.getByRole('alertdialog', { name: kind === 'chapter' ? 'Delete Chapter' : 'Delete Book' });
        const confirm = dialog.getByRole('button', { name: kind === 'chapter' ? 'Delete' : 'Delete Book', exact: true });
        await confirm.click();
        await expect(dialog.getByRole('alert')).toContainText('Nothing was deleted. Please retry.', { timeout: 2500 });
        await expect(page).toHaveURL(managePath);
        await expect(confirm).toBeEnabled();
        await confirm.click();
        await expect(dialog).toHaveCount(0);
        expect(attempts).toBe(2);
        if (kind === 'chapter') await expect(page.getByRole('heading', { name: chapter.title })).toHaveCount(0);
        else await expect(page).toHaveURL('/write');
    });
}
