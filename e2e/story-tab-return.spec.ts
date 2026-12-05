import { expect, test } from '@playwright/test';

test('returning from a reviewer profile keeps the same story tab', async ({ page }) => {
    const book = { id: 'story-tab-fixture', title: 'Return to the discussion', summary: 'A story with a review.',
        author: { id: 'book-tab-writer', name: 'Fixture Writer', avatarUrl: '' }, coverUrl: '', genres: [], tags: [],
        publicationStatus: 'published', readingStatus: 'Ongoing', ageRating: 'ALL_AGES', chapters: [],
        rating: 4, reviewsCount: 1, viewCount: 0, likesCount: 0, commentCount: 0 };
    const reviewer = { id: 'public-review-reader', name: 'Reader in the story' };
    const review = { id: 'return-review', userId: reviewer.id, user: reviewer,
        date: '2026-12-01', rating: 4, comment: 'I wanted to return to this review.', replies: [] };
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
        if (path === '/api/books/' + book.id + '/reviews') return route.fulfill({ json: [review] });
        if (path === '/api/users/' + reviewer.id + '/profile') return route.fulfill({ json: { id: reviewer.id, username: reviewer.name } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/book/' + book.id);
    const reviews = page.getByRole('button', { name: 'Reviews', exact: true });
    await reviews.click();
    await page.getByRole('link', { name: reviewer.name, exact: true }).click();
    await expect(page.getByRole('heading', { name: reviewer.name, level: 1 })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL('/book/' + book.id);
    await expect(reviews).toHaveAttribute('aria-pressed', 'true', { timeout: 2500 });
    await expect(page.getByText(review.comment, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chapters', exact: true })).toHaveAttribute('aria-pressed', 'false');
});
