import { expect, test } from '@playwright/test';

test('duplicating a chapter while filtering drafts out links to the confirmed copy', async ({ page }) => {
    const writer = { id: 'chapter-copy-writer', name: 'Fixture Writer', avatarUrl: '' };
    const bookId = 'chapter-copy-story';
    const source = { id: 'source', title: 'The public chapter', status: 'published', wordCount: 100, viewCount: 45, likesCount: 0, commentCount: 0 };
    const confirmed = { ...source, id: 'confirmed-copy', title: 'The public chapter (copy)', status: 'draft' };
    const unrelated = { ...confirmed, id: 'another-tab-copy' };
    let copies = 0;
    const user = (chapters: typeof source[]) => ({ id: writer.id, username: writer.name, library: [], following: [],
        writtenBooks: [{ id: bookId, title: 'A story worth copying', author: writer, coverUrl: '', genres: [], tags: [], chapters,
            readingStatus: 'Ongoing', publicationStatus: 'published' }], hasSeenWritingDemo: true });
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'writer-chapter-copy-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: user(copies ? [source, unrelated, confirmed] : [source]) });
        if (path === '/api/books/' + bookId + '/chapters/' + source.id + '/duplicate') {
            expect(route.request().method()).toBe('POST');
            copies++;
            return route.fulfill({ json: { chapterId: confirmed.id, user: user([source, unrelated, confirmed]) } });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/write/book/' + bookId + '/manage');
    const filter = page.getByRole('combobox', { name: 'Chapter status' });
    await filter.selectOption('published');
    await page.getByLabel('Actions for The public chapter').click();
    await page.getByRole('button', { name: 'Duplicate as private draft' }).click();
    const notice = page.getByRole('status').filter({ hasText: 'Chapter copied as a private draft.' });
    await expect(notice).toBeVisible({ timeout: 2500 });
    await expect(page.getByRole('link', { name: 'Open copied chapter' })).toHaveAttribute('href',
        '/write/book/' + bookId + '/chapter/' + confirmed.id + '/edit');
    await expect(filter).toHaveValue('published');
    await expect(page.locator('.ww-manage-chapter-card')).toHaveCount(1);
    expect(copies).toBe(1);
});
