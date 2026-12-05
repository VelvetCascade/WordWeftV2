import { expect, test } from '@playwright/test';

test('sorting Home stories remains available and keeps the last successful set if a new sort fails', async ({ page }) => {
    const makeBook = (id: string, title: string) => ({
        id, title, coverUrl: '', author: { id: 'writer', name: 'Fixture Writer', avatarUrl: '' },
        genres: ['Fantasy'], tags: [], readingStatus: 'Ongoing', publicationStatus: 'published', ageRating: 'ALL_AGES', chapters: [],
    });
    const previous = makeBook('previous-fixture', 'The first story stays');
    const newer = makeBook('newer-fixture', 'A newly discovered story');
    let sortingRequests = 0;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
        if (url.pathname === '/api/books') {
            const requested = url.searchParams.get('sort') === 'new';
            if (requested && ++sortingRequests === 1) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
            return route.fulfill({ json: { content: [requested ? newer : previous], hasMore: false, totalElements: 1, page: 0 } });
        }
        if (url.pathname === '/api/books/hero') return route.fulfill({ json: { stories: [], novels: [], poems: [] } });
        if (url.pathname === '/api/books/home-genres') return route.fulfill({ json: {} });
        return route.fulfill({ json: [] });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/home');
    const stories = page.getByRole('region', { name: 'Find a story. Stay for a chapter.' });
    await expect(stories.getByRole('heading', { name: previous.title })).toBeVisible();
    await stories.getByRole('button', { name: /Most read this week/ }).click({ timeout: 2500 });
    await stories.getByRole('menuitemradio', { name: 'New arrivals' }).click();
    const error = stories.getByRole('alert');
    await expect(error).toContainText(/Still showing.*Most read this week/i);
    await expect(stories.getByRole('heading', { name: previous.title })).toBeVisible();
    await error.getByRole('button', { name: 'Try again' }).click();
    await expect(stories.getByRole('heading', { name: newer.title })).toBeVisible();
    await expect(stories.getByRole('heading', { name: previous.title })).toHaveCount(0);
    await expect(error).toHaveCount(0);
    expect(sortingRequests).toBe(2);
});
