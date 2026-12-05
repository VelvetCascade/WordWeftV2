import { test, expect } from './fixtures';

const story = {
    id: 'reader-retry-story', title: 'The River Crossing', summary: 'A story about crossing the river.',
    author: { id: 'reader-retry-author', name: 'Test Author', avatarUrl: '/favicon.svg', bio: '' },
    coverUrl: '/favicon.svg', genres: ['Fantasy'], tags: [], publicationStatus: 'published',
    readingStatus: 'Ongoing', ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0,
    viewCount: 0, likesCount: 0, commentCount: 0,
    chapters: [{
        id: 'reader-retry-chapter', title: 'At the River', status: 'published',
        wordCount: 100, viewCount: 0, likesCount: 0, commentCount: 0,
        isLiked: false, contentWarnings: [],
    }],
};
const bookPath = `/book/${story.id}`;
const chapter = story.chapters[0];
const chapterPath = `${bookPath}/chapter/${chapter.id}`;
const contentPath = `/api/books/${story.id}/chapters/${chapter.id}/content`;

test('a chapter can be retried in place after an unavailable response', async ({ page }) => {
    let attempts = 0;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === `/api/books/${story.id}`) return route.fulfill({ json: story });
        if (path === contentPath) {
            if (++attempts === 1) return route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } });
            return route.fulfill({ json: {
                bookId: story.id, bookTitle: story.title, chapterId: chapter.id, chapterTitle: chapter.title,
                chapterIndex: 0, access: 'FULL', content: '<p>We reached the river before dawn.</p>',
                previewWordCount: 100, fullWordCount: 100,
            } });
        }
        return route.fulfill({ json: [] });
    });

    await page.goto(chapterPath);
    await expect(page.getByRole('heading', { name: 'This chapter could not be loaded' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Return to story' })).toHaveAttribute('href', bookPath);
    const urlBeforeRetry = page.url();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: chapter.title, exact: true })).toBeVisible();
    await expect(page.locator('.reader-copy')).toContainText('We reached the river before dawn.');
    expect(page.url()).toBe(urlBeforeRetry);
    expect(attempts).toBe(2);
});
