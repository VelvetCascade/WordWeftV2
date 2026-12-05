import { expect, test } from '@playwright/test';

test('library links open the saved chapter or an unreleased story in another tab', async ({ page, context }) => {
    const base = { coverUrl: '', author: { id: 'writer', name: 'Fixture Writer', avatarUrl: '' },
        genres: [], tags: [], ageRating: 'ALL_AGES', readingStatus: 'Ongoing', publicationStatus: 'published' };
    const started = { ...base, id: 'saved-reading-link', title: 'The saved crossing',
        chapters: [{ id: 'opening', title: 'Opening', status: 'published' }, { id: 'ridge', title: 'The ridge', status: 'published' }] };
    const forthcoming = { ...base, id: 'forthcoming-link', title: 'The next crossing', chapters: [] };
    await context.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'library-reading-links-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await context.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'reading-link-recipient', username: 'Fixture Reader', following: [], writtenBooks: [], hasSeenWritingDemo: true,
            library: [{ id: 'all', name: 'All books', books: [started, forthcoming] }],
        } });
        if (path === '/api/reading/progress') return route.fulfill({ json: {
            [started.id]: { overallProgress: 60, lastReadChapterId: 'ridge', lastReadChapterIndex: 1,
                chapters: { opening: { progress: 100 }, ridge: { progress: 20 } } },
        } });
        if (path === '/api/books/' + started.id) return route.fulfill({ json: started });
        if (path === '/api/books/' + started.id + '/chapters/ridge/content') return route.fulfill({ json: {
            bookId: started.id, bookTitle: started.title, chapterId: 'ridge', chapterTitle: 'The ridge',
            chapterIndex: 1, access: 'FULL', content: '<p>The ridge was silent.</p>', previewWordCount: 8, fullWordCount: 8,
        } });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/library');
    const resume = page.getByRole('region', { name: 'Continue reading' });
    const read = resume.getByRole('link', { name: 'Continue chapter 2' });
    const chapterUrl = '/book/' + started.id + '/chapter/ridge';
    await expect(read).toHaveAttribute('href', chapterUrl, { timeout: 2500 });
    const opened = context.waitForEvent('page');
    await read.click({ modifiers: ['ControlOrMeta'] });
    const reader = await opened;
    await expect(reader).toHaveURL(chapterUrl);
    await expect(reader.locator('.reader-copy')).toContainText('The ridge was silent.');
    await expect(page).toHaveURL('/library');
    await reader.close();
    await page.getByRole('button', { name: /^All stories/ }).click();
    await expect(page.getByRole('link', { name: 'Story details: ' + forthcoming.title }).last())
        .toHaveAttribute('href', '/book/' + forthcoming.id);
});
