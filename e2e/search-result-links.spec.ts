import { expect, test } from '@playwright/test';

test('search story and writer cards use real links that can open separately', async ({ page, context }) => {
    await context.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await context.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/search') return route.fulfill({ json: {
            books: { items: [{ id: 'story-link', title: 'The river tale', coverUrl: '', genres: [], rating: 0, score: 1 }], total: 1, totalPages: 1, page: 0 },
            authors: { items: [{ id: 'writer-link', name: 'River Writer', avatarUrl: '', bio: '', followersCount: 0 }], total: 1, totalPages: 1, page: 0 },
        } });
        if (path === '/api/books/story-link') return route.fulfill({ json: {
            id: 'story-link', title: 'The river tale', summary: 'A story about the river.', coverUrl: '',
            author: { id: 'writer-link', name: 'River Writer', avatarUrl: '' }, genres: [], tags: [], chapters: [],
            publicationStatus: 'published', readingStatus: 'Ongoing', ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0,
        } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/search?q=River');
    const story = page.getByRole('link', { name: 'Open The river tale', exact: true });
    await expect(story).toHaveAttribute('href', '/book/story-link', { timeout: 2500 });
    await expect(page.getByRole('link', { name: "Open River Writer's profile", exact: true })).toHaveAttribute('href', '/author/writer-link');
    const opened = context.waitForEvent('page');
    await story.click({ modifiers: ['ControlOrMeta'] });
    const storyPage = await opened;
    await expect(storyPage).toHaveURL('/book/story-link');
    await expect(storyPage.getByRole('heading', { name: 'The river tale', exact: true })).toBeVisible();
    await expect(page).toHaveURL('/search?q=River');
    await storyPage.close();
});
