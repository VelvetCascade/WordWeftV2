import { expect, test } from '@playwright/test';

for (const kind of ['remove', 'restart'] as const) {
    test(`library ${kind} can be retried without finding the story again`, async ({ page }) => {
        const book = { id: 'library-action-book', title: 'A library story', coverUrl: '', summary: 'Saved to read.',
            author: { id: 'writer', name: 'Fixture Writer', avatarUrl: '' }, genres: [], ageRating: 'ALL_AGES',
            readingStatus: 'Ongoing', chapters: [{ id: 'first', title: 'The opening', status: 'published' }] };
        const originalProgress = { overallProgress: 35, lastReadChapterIndex: 0, lastReadChapterId: 'first',
            lastReadScrollPosition: 400, chapters: { first: { progress: 35, scrollPosition: 400 } } };
        let removed = false;
        let attempts = 0;
        const user = () => ({ id: 'library-action-reader', username: 'Fixture Reader', following: [], writtenBooks: [],
            library: [{ id: 'all', name: 'All books', books: removed ? [] : [book] }], hasSeenWritingDemo: true });
        await page.addInitScript(() => {
            localStorage.setItem('wordweft_jwt', 'library-action-fixture');
            localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
            localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
        });
        await page.route('**/api/**', route => {
            const path = new URL(route.request().url()).pathname;
            if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
            if (path === '/api/users/me') return route.fulfill({ json: user() });
            if (path === '/api/reading/progress') return route.fulfill({ json: { [book.id]: originalProgress } });
            if (path === (kind === 'remove' ? '/api/library/' : '/api/reading/progress/') + book.id) {
                expect(route.request().method()).toBe('DELETE');
                if (++attempts === 1) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
                if (kind === 'restart') return route.fulfill({ status: 204 });
                removed = true;
                return route.fulfill({ json: user() });
            }
            if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
            if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
            if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
            return route.fulfill({ json: [] });
        });
        await page.goto('/library');
        await page.getByRole('button', { name: /^All stories/ }).click();
        await page.getByRole('textbox', { name: 'Search your library' }).fill(book.title);
        const card = page.locator('.ww-library-book-v2');
        const remove = kind === 'remove';
        await card.getByRole('button', { name: remove ? `Remove ${book.title} from library` : `Restart ${book.title}` }).click();
        const dialog = page.getByRole('alertdialog', { name: remove ? 'Remove this book?' : 'Restart this book?' });
        const confirm = dialog.getByRole('button', { name: remove ? 'Remove book' : 'Restart progress' });
        await confirm.click();
        await expect(dialog.getByRole('alert')).toHaveText(remove ? 'The book could not be removed. Try again.' : 'Reading progress could not be restarted. Try again.', { timeout: 2500 });
        await expect(card).toContainText('35% read');
        await confirm.click();
        await expect(dialog).toBeHidden();
        if (remove) await expect(card).toHaveCount(0);
        else await expect(card).toContainText('Saved for later');
        expect(attempts).toBe(2);
    });
}
