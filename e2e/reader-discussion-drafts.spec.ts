import { expect, test } from '@playwright/test';

test('draft comments stay attached to the passage they were written for', async ({ page }) => {
    const storyId = 'comment-drafts-fixture';
    const chapterId = 'comment-drafts-chapter';
    const chapter = { id: chapterId, title: 'A fork in the road', status: 'published', wordCount: 100 };
    const story = {
        id: storyId, title: 'Through the hills', summary: 'A discussion fixture.',
        author: { id: 'fixture-writer', name: 'Test Writer', avatarUrl: '' },
        coverUrl: '', genres: [], tags: [], publicationStatus: 'published',
        readingStatus: 'Ongoing', ageRating: 'ALL_AGES', chapters: [chapter],
    };
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'reader-discussion-drafts-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'fixture-reader', username: 'Test Reader', library: [], writtenBooks: [], following: [],
        } });
        if (path === `/api/books/${storyId}`) return route.fulfill({ json: story });
        if (path === `/api/books/${storyId}/chapters/${chapterId}/content`) return route.fulfill({ json: {
            bookId: storyId, bookTitle: story.title, chapterId, chapterTitle: chapter.title,
            chapterIndex: 0, access: 'FULL', content: '<p>The road went north.</p><p>The path went south.</p>',
            fullWordCount: 100, previewWordCount: 100,
        } });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        if (path.startsWith('/api/reading/progress/')) return route.fulfill({ json: null });
        return route.fulfill({ json: [] });
    });

    await page.goto(`/book/${storyId}/chapter/${chapterId}`);
    const openDiscussion = async (index: number) => {
        const button = page.locator(`#paragraph-${index}`).getByRole('button', { name: 'Comment on this paragraph' });
        await button.focus();
        await page.keyboard.press('Enter');
        return page.getByRole('dialog', { name: `Passage ${index + 1}` });
    };
    const first = await openDiscussion(0);
    await first.getByRole('textbox', { name: 'Your comment' }).fill('A question about the northern road.');
    await first.getByRole('button', { name: 'Close discussion' }).click();
    const second = await openDiscussion(1);
    await expect(second.getByRole('textbox', { name: 'Your comment' })).toHaveValue('', { timeout: 2500 });
    await second.getByRole('textbox', { name: 'Your comment' }).fill('A separate thought about the path.');
    await second.getByRole('button', { name: 'Close discussion' }).click();
    await openDiscussion(0);
    await expect(first.getByRole('textbox', { name: 'Your comment' })).toHaveValue('A question about the northern road.');
    await first.getByRole('navigation', { name: 'Discussion scope' }).getByRole('button', { name: /^Chapter/ }).click();
    await expect(page.getByRole('dialog', { name: 'Story discussions' }).getByRole('textbox', { name: 'Your comment' })).toHaveValue('');
});
