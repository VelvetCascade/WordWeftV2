import { expect, test } from '@playwright/test';

test('a published story remains readable without a synopsis', async ({ page }) => {
    const book = { id: 'no-synopsis-fixture', title: 'A story without a synopsis', summary: null, description: null,
        author: { id: 'unreleased-guide-writer', name: 'Fixture Writer', avatarUrl: '' }, coverUrl: '',
        genres: ['Adventure'], tags: [], publicationStatus: 'published', readingStatus: 'Ongoing',
        ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0, chapters: [{ id: 'opening', title: 'Chapter one', status: 'published', wordCount: 120, viewCount: 0, likesCount: 0, commentCount: 0 }] };
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
        return route.fulfill({ json: [] });
    });
    await page.goto('/book/' + book.id);
    await expect(page.getByRole('heading', { name: book.title, level: 1 })).toBeVisible({ timeout: 2500 });
    await expect(page.getByText('No synopsis has been added yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Read from beginning' })).toBeEnabled();
    await expect(page.getByRole('complementary', { name: 'Table of contents' }).getByRole('link', { name: /^Chapter one/ })).toBeVisible();
});
