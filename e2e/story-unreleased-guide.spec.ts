import { expect, test } from '@playwright/test';

test('a story without released chapters explains the empty guide instead of offering a dead list', async ({ page }) => {
    const book = { id: 'unreleased-guide-fixture', title: 'Before the first chapter', summary: 'The story is announced.',
        author: { id: 'unreleased-guide-writer', name: 'Fixture Writer', avatarUrl: '' }, coverUrl: '',
        genres: ['Adventure'], tags: [], publicationStatus: 'published', readingStatus: 'Ongoing',
        ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0, chapters: [] };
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
    await expect(page.getByRole('heading', { name: book.title, level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chapters coming soon' })).toBeDisabled();
    const contents = page.getByRole('complementary', { name: 'Table of contents' });
    await expect(contents.getByText('No chapters have been released yet.')).toBeVisible({ timeout: 2500 });
    await expect(contents.getByRole('button', { name: 'View all chapters' })).toHaveCount(0);
    await expect(contents.getByRole('region', { name: 'Chapter list' })).toHaveCount(0);
    const guide = page.getByRole('region', { name: 'Chapters', exact: true });
    await expect(guide.getByRole('link', { name: 'Discover other stories' })).toHaveAttribute('href', '/category');
});
