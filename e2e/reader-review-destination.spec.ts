import { expect, test } from '@playwright/test';

test('the completed reader’s review link opens the review section directly', async ({ page }) => {
    const book = { id: 'reader-review-destination-book', title: 'A story worth reviewing', summary: 'A finished story.',
        author: { id: 'reader-review-writer', name: 'Fixture Writer', avatarUrl: '' }, coverUrl: '', genres: [], tags: [],
        publicationStatus: 'published', readingStatus: 'Completed', ageRating: 'ALL_AGES',
        rating: 4, reviewsCount: 1, viewCount: 0, likesCount: 0, commentCount: 0,
        chapters: [{ id: 'final', title: 'The last page', status: 'published', wordCount: 90, viewCount: 0, likesCount: 0, commentCount: 0 }] };
    const review = { id: 'reader-review-target', userId: 'another-reader', user: { id: 'another-reader', name: 'Fixture Reader' },
        date: '2026-12-01', rating: 4, comment: 'The last page stayed with me.', replies: [] };
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
        if (path === '/api/books/' + book.id + '/reviews') return route.fulfill({ json: [review] });
        if (path === '/api/books/' + book.id + '/chapters/final/content') return route.fulfill({ json: {
            bookId: book.id, bookTitle: book.title, chapterId: 'final', chapterTitle: 'The last page',
            chapterIndex: 0, access: 'FULL', content: '<p>She closed the book.</p>', fullWordCount: 4, previewWordCount: 4,
        } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/book/' + book.id + '/chapter/final');
    await page.getByRole('link', { name: 'Rate or review this story' }).click();
    const heading = page.getByRole('heading', { name: 'Community Reviews', exact: true });
    await expect(heading).toBeVisible({ timeout: 2500 });
    await expect(heading).toBeInViewport();
    await expect(heading).toBeFocused();
    await expect(page.getByText(review.comment, { exact: true })).toBeVisible();
});
