import { expect, test } from '@playwright/test';

test('the story chapter guide finds the original chapter number and keeps the search after reading', async ({ page }) => {
    const story = {
        id: 'story-filter-fixture', title: 'Across the River', summary: 'A long journey.',
        author: { id: 'fixture-guide-writer', name: 'Guide Writer', avatarUrl: '' }, coverUrl: '',
        genres: ['Adventure'], tags: [], publicationStatus: 'published', readingStatus: 'Ongoing',
        ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0,
        chapters: Array.from({ length: 22 }, (_, i) => ({
            id: 'guide-' + (i + 1), title: i === 11 ? 'Au-delà du col' : 'Crossing ' + (i + 1),
            status: 'published', wordCount: 120, viewCount: 0, likesCount: 0, commentCount: 0,
        })),
    };
    const storyPath = '/book/' + story.id;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/books/' + story.id) return route.fulfill({ json: story });
        if (path === '/api/books/' + story.id + '/chapters/guide-12/content') return route.fulfill({ json: {
            bookId: story.id, bookTitle: story.title, chapterId: 'guide-12', chapterTitle: 'Au-delà du col',
            chapterIndex: 11, access: 'FULL', content: '<p>She crested the ridge.</p>',
            previewWordCount: 120, fullWordCount: 120,
        } });
        return route.fulfill({ json: [] });
    });
    await page.goto(storyPath);
    const guide = page.getByRole('region', { name: 'Chapters', exact: true });
    const search = guide.getByRole('searchbox', { name: 'Find a chapter' });
    await expect(search).toBeVisible({ timeout: 2500 });
    await page.getByRole('button', { name: 'Reviews', exact: true }).click();
    await expect(guide).toHaveCount(0);
    await page.getByRole('button', { name: 'View all chapters' }).press('Enter');
    await expect(guide.getByRole('heading', { name: 'Chapters' })).toBeFocused({ timeout: 2500 });
    await page.keyboard.press('Tab');
    await expect(search).toBeFocused();
    const results = guide.locator('.ww-story-full-contents');
    await search.fill('chapter 12');
    const result = results.getByRole('link', { name: /Au-delà du col/ });
    await expect(results.getByRole('link')).toHaveCount(1);
    await expect(result).toHaveAttribute('href', storyPath + '/chapter/guide-12');
    await search.fill('missing chapter');
    await expect(guide.getByText('No chapters match.')).toBeVisible();
    await guide.getByRole('button', { name: 'Clear chapter search' }).click();
    await expect(results.getByRole('link')).toHaveCount(22);
    await search.fill('au-dela');
    await expect(result).toBeVisible({ timeout: 2500 });
    await result.press('Enter');
    await expect(page.locator('.reader-copy')).toContainText('She crested the ridge.');
    await page.getByRole('button', { name: 'Back to Across the River' }).press('Enter');
    await expect(search).toHaveValue('au-dela');
    await expect(results.getByRole('link')).toHaveCount(1);
    await expect(result).toBeFocused();
});
