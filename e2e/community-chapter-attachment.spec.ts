import { expect, test } from '@playwright/test';

test('a community attachment opens its chapter by ID after the chapter order changes', async ({ page }) => {
    const author = { id: 'attachment-writer', name: 'Fixture Writer', avatarUrl: '', badges: [], following: false };
    const book = { id: 'chapter-attachment-book', title: 'The changed book', author, genres: [], tags: [], coverUrl: '',
        ageRating: 'ALL_AGES', chapters: [
            { id: 'first', title: 'The opening', status: 'published' },
            { id: 'reordered', title: 'The true destination', status: 'published' },
        ] };
    const post = { id: 'attachment-post', title: 'Chapter discussion', body: 'The order changed.',
        type: 'RELEASE', author, circle: { id: 'general', slug: 'general', name: 'General', rules: [] },
        status: 'ACTIVE', createdAt: '2026-12-01T12:00:00Z', contentWarnings: [], likeCount: 0, commentCount: 0,
        attachment: { bookId: book.id, chapterId: 'reordered', chapterIndex: 0, chapterTitle: 'The true destination',
            ageRating: 'ALL_AGES', authorName: author.name, title: book.title, coverUrl: '' } };
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/community/feed') return route.fulfill({ json: { items: [post], nextCursor: null } });
        if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
        if (path === '/api/books/' + book.id + '/chapters/reordered/content') return route.fulfill({ json: {
            bookId: book.id, bookTitle: book.title, chapterId: 'reordered', chapterTitle: 'The true destination',
            chapterIndex: 1, access: 'FULL', content: '<p>This is the chapter the post described.</p>',
            previewWordCount: 8, fullWordCount: 8,
        } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/community');
    const link = page.getByRole('link', { name: /The changed book.*The true destination/ });
    const destination = '/book/' + book.id + '/chapter/reordered';
    await expect(link).toHaveAttribute('href', destination, { timeout: 2500 });
    await link.click();
    await expect(page).toHaveURL(destination);
    await expect(page.locator('.reader-copy')).toContainText('This is the chapter the post described.');
});
