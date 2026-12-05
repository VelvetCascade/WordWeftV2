import { expect, test, type Page } from '@playwright/test';

async function openFinder(page: Page, content: string, width = 390) {
    const storyId = 'find-many-fixture';
    const chapterId = 'find-many-chapter';
    const chapter = { id: chapterId, title: 'The long lantern walk', status: 'published', wordCount: 800 };
    const story = {
        id: storyId, title: 'Through the hills', summary: 'A long story.',
        author: { id: 'fixture-writer', name: 'Test Writer', avatarUrl: '' },
        coverUrl: '', genres: ['Fantasy'], tags: [], publicationStatus: 'published',
        readingStatus: 'Ongoing', ageRating: 'ALL_AGES', chapters: [chapter],
    };
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === `/api/books/${storyId}`) return route.fulfill({ json: story });
        if (path === `/api/books/${storyId}/chapters/${chapterId}/content`) return route.fulfill({ json: {
            bookId: storyId, bookTitle: story.title, chapterId, chapterTitle: chapter.title,
            chapterIndex: 0, access: 'FULL', content, fullWordCount: 800, previewWordCount: 800,
        } });
        return route.fulfill({ json: [] });
    });

    await page.setViewportSize({ width, height: 740 });
    await page.goto(`/book/${storyId}/chapter/${chapterId}`);
    await page.getByRole('button', { name: /^Open saved passages/ }).click();
    const tools = page.getByRole('dialog', { name: 'Passages & find' });
    return tools;
}

test('find in a chapter reaches matching passages beyond the first fifty', async ({ page }) => {
    const content = Array.from({ length: 74 }, (_, index) =>
        `<p>Lantern ${index + 1}: the hills were quiet near the river.</p>`).join('');
    const tools = await openFinder(page, content);
    const find = tools.getByRole('searchbox', { name: 'Find in this chapter' });
    await find.fill('lantern');
    const results = tools.locator('.reader-find-results').getByRole('button');
    await expect(results).toHaveCount(50);
    await tools.getByRole('button', { name: 'Show 24 more matches' }).click({ timeout: 2500 });
    await expect(results).toHaveCount(74);
    await expect(results.nth(50)).toBeFocused();
    await tools.getByRole('button', { name: /^Passage 74\b/ }).click();
    await expect(tools).toHaveCount(0);
    await expect(page.locator('#paragraph-73')).toBeFocused();
});


test('find shows the matching text even when the query has extra spaces and punctuation', async ({ page }) => {
    const lead = 'Quiet hills stretched into the fog. '.repeat(12);
    const tools = await openFinder(page, `<p>${lead}At the bridge, [Silver Lantern] lit the stones.</p>`, 720);
    await tools.getByRole('searchbox', { name: 'Find in this chapter' }).fill('  [silver   lantern]  ');
    const match = tools.locator('.reader-find-results').getByRole('button', { name: /^Passage 1/ });
    await expect(match).toContainText('[Silver Lantern]', { timeout: 2500 });
    await expect(match.locator('mark')).toHaveText('[Silver Lantern]');
});
