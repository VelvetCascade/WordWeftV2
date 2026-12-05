import { expect, test } from '@playwright/test';

test('an opening’s story link can open separately without losing the feed card', async ({ page, context }) => {
    const bookId = 'native-hook-story';
    await context.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await context.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/discovery/hooks') return route.fulfill({ json: { items: [{
            bookId, chapterId: 'opening', title: 'The same opening', chapterTitle: 'Opening', authorId: 'fixture-author',
            authorName: 'Fixture Writer', coverUrl: '', genres: ['Adventure'], matchedGenres: [],
            likesCount: 0, liked: false, readingMinutes: 1, excerpt: 'An opening to keep browsing from.', wordCount: 7,
        }], tasteGenres: [], personalized: false } });
        if (path === '/api/books/' + bookId) return route.fulfill({ json: {
            id: bookId, title: 'The same opening', summary: 'Fixture story details.', coverUrl: '',
            author: { id: 'fixture-author', name: 'Fixture Writer', avatarUrl: '' }, genres: [], tags: [], chapters: [],
            publicationStatus: 'published', readingStatus: 'Ongoing', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0,
        } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/hooks');
    const story = page.getByRole('link', { name: 'Open story' });
    await expect(story).toHaveAttribute('href', '/book/' + bookId, { timeout: 2500 });
    const nextTab = context.waitForEvent('page');
    await story.click({ modifiers: ['ControlOrMeta'] });
    const opened = await nextTab;
    await expect(opened).toHaveURL('/book/' + bookId);
    await expect(opened.getByRole('heading', { name: 'The same opening', level: 1 })).toBeVisible();
    await expect(page).toHaveURL('/hooks');
    await expect(page.getByRole('heading', { name: 'The same opening', level: 2 })).toBeVisible();
    await opened.close();
});
