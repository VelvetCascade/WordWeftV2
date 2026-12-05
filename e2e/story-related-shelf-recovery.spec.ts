import { expect, test } from '@playwright/test';

test('a story stays usable and its author shelf can retry independently', async ({ page }) => {
    const author = { id: 'related-shelf-writer', name: 'Fixture Writer', avatarUrl: '' };
    const book = { id: 'related-shelf-current', title: 'The first river', summary: 'A story about a river.', coverUrl: '',
        author, genres: ['Adventure'], tags: [], publicationStatus: 'published', readingStatus: 'Ongoing',
        ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0,
        chapters: [{ id: 'river-first', title: 'First crossing', status: 'published', wordCount: 30, likesCount: 0, viewCount: 0, commentCount: 0 }] };
    const related = { ...book, id: 'other-river-story', title: 'Beyond the second river' };
    let detailsRequests = 0;
    let relatedRequests = 0;
    let healthy = false;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/books/' + book.id) { detailsRequests++; return route.fulfill({ json: book }); }
        if (path === '/api/books/author/' + author.id) {
            relatedRequests++;
            if (!healthy) return route.fulfill({ status: 503, json: { message: 'Author shelf unavailable' } });
            return route.fulfill({ json: [book, related] });
        }
        return route.fulfill({ json: [] });
    });

    await page.goto('/book/' + book.id);
    await expect(page.getByRole('heading', { name: book.title, exact: true })).toBeVisible();
    const shelf = page.getByRole('region', { name: 'More from ' + author.name });
    const retry = shelf.getByRole('button', { name: 'Retry author shelf' });
    await expect(retry).toBeVisible({ timeout: 2500 });
    const beforeDetails = detailsRequests;
    const beforeRelated = relatedRequests;
    healthy = true;
    await retry.click();
    await expect(shelf.getByRole('heading', { name: related.title })).toBeVisible();
    await expect(shelf.getByRole('heading', { name: book.title, exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: book.title, exact: true })).toBeVisible();
    await expect(retry).toHaveCount(0);
    expect(detailsRequests).toBe(beforeDetails);
    expect(relatedRequests).toBeGreaterThan(beforeRelated);
});
