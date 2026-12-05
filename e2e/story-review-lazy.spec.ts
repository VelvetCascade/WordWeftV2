import { expect, test } from '@playwright/test';

test('opening a story defers reviews until requested and the reviews retry independently', async ({ page }) => {
    const author = { id: 'lazy-reviews-writer', name: 'Fixture Writer', avatarUrl: '' };
    const book = { id: 'lazy-reviews-book', title: 'A story before its reviews', summary: 'An independent reading experience.',
        author, coverUrl: '', genres: [], tags: [], publicationStatus: 'published', readingStatus: 'Ongoing',
        ageRating: 'ALL_AGES', rating: 4, reviewsCount: 1, viewCount: 0, likesCount: 0, commentCount: 0, chapters: [] };
    const review = { id: 'first-review', userId: 'reviews-reader', user: { id: 'reviews-reader', name: 'Fixture Reader', avatarUrl: '' },
        date: '2026-12-01', rating: 4, comment: 'A review that loads only when asked.', replies: [] };
    let bookRequests = 0;
    let relatedRequests = 0;
    let reviewRequests = 0;
    let reviewServiceReady = false;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/books/' + book.id) { bookRequests++; return route.fulfill({ json: book }); }
        if (path === '/api/books/author/' + author.id) { relatedRequests++; return route.fulfill({ json: [] }); }
        if (path === '/api/books/' + book.id + '/reviews') {
            reviewRequests++;
            if (!reviewServiceReady) return route.fulfill({ status: 503, json: { message: 'Reviews are temporarily unavailable.' } });
            return route.fulfill({ json: [review] });
        }
        return route.fulfill({ json: [] });
    });
    await page.goto('/book/' + book.id);
    const heading = page.getByRole('heading', { name: book.title, level: 1 });
    await expect(heading).toBeVisible();
    await expect.poll(() => relatedRequests).toBeGreaterThan(0);
    expect(reviewRequests).toBe(0);
    await page.getByRole('button', { name: 'Reviews', exact: true }).click();
    const retry = page.getByRole('button', { name: 'Retry reviews' });
    await expect(retry).toBeVisible();
    const bookBaseline = bookRequests;
    reviewServiceReady = true;
    await retry.click();
    await expect(page.getByText(review.comment)).toBeVisible();
    await expect(heading).toBeVisible();
    await page.getByRole('button', { name: 'Chapters', exact: true }).click();
    await page.getByRole('button', { name: 'Reviews', exact: true }).click();
    await expect(page.getByText(review.comment)).toBeVisible();
    expect(bookRequests).toBe(bookBaseline);
    expect(reviewRequests).toBe(2);
});
