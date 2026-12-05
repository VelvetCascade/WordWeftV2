import { expect, test } from '@playwright/test';

test('a failed home genre shelf can retry without reloading the other discovery sections', async ({ page }) => {
    const book = {
        id: 'shelf-fixture-story', title: 'The glass orchard', coverUrl: '',
        author: { id: 'writer', name: 'Fixture Writer', avatarUrl: '' }, genres: ['Fantasy'], tags: [],
        readingStatus: 'Ongoing', publicationStatus: 'published', ageRating: 'ALL_AGES', chapters: [],
    };
    let shelfRequests = 0;
    let featuredRequests = 0;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/books/home-genres') {
            if (++shelfRequests === 1) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
            return route.fulfill({ json: { Fantasy: [book] } });
        }
        if (path === '/api/books/genres/ranked') return route.fulfill({ json: [{ name: 'Fantasy', bookCount: 1, readCount: 10 }] });
        if (path === '/api/books/hero') return route.fulfill({ json: { stories: [], novels: [], poems: [] } });
        if (path === '/api/books') {
            featuredRequests++;
            return route.fulfill({ json: { content: [], hasMore: false, totalElements: 0, page: 0 } });
        }
        return route.fulfill({ json: [] });
    });

    await page.goto('/home');
    await expect(page.getByRole('heading', { name: 'Stories across genres.' })).toBeVisible();
    await page.locator('footer').scrollIntoViewIfNeeded();
    const retry = page.getByRole('button', { name: 'Retry genre shelves' });
    await expect(retry).toBeVisible({ timeout: 2500 });
    await retry.click();
    const shelves = page.getByRole('region', { name: 'Choose a shelf.' });
    await expect(shelves.getByText(book.title)).toBeVisible();
    await expect(shelves.getByRole('button', { name: 'Fantasy', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(retry).toHaveCount(0);
    expect(shelfRequests).toBe(2);
    expect(featuredRequests).toBe(1);
});
