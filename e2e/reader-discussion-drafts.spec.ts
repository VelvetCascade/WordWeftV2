import { expect, test, type Page } from '@playwright/test';

async function openDiscussionStory(page: Page, options: { query?: string; comments?: unknown[] } = {}) {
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
        if (path === `/api/books/${storyId}/chapters/${chapterId}/comments`) return route.fulfill({ json: options.comments ?? [] });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        if (path.startsWith('/api/reading/progress/')) return route.fulfill({ json: null });
        return route.fulfill({ json: [] });
    });

    await page.goto(`/book/${storyId}/chapter/${chapterId}${options.query ?? ''}`);
}

test('draft comments stay attached to the passage they were written for', async ({ page }) => {
    await openDiscussionStory(page);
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


test('a missing linked comment leaves the chapter conversation usable', async ({ page }) => {
    await openDiscussionStory(page, {
        query: '?discussion=all&comment=missing-comment',
        comments: [{ id: 'other-comment', paragraphIndex: null, parentId: null, content: 'I loved the fork in the road.',
            createdAt: '2026-12-01T08:00:00Z', user: { id: 'other-reader', name: 'Other reader', avatarUrl: '' } }],
    });
    const drawer = page.getByRole('dialog', { name: 'Story discussions' });
    await expect(drawer.getByText('I loved the fork in the road.')).toBeVisible();
    await expect(drawer.getByRole('status').filter({ hasText: 'The linked comment is no longer available.' }))
        .toBeVisible({ timeout: 2500 });
    await expect(drawer.getByRole('textbox', { name: 'Your comment' })).toBeEditable();
});

test('an available linked comment receives focus after the discussion opens', async ({ page }) => {
    await openDiscussionStory(page, {
        query: '?discussion=all&comment=linked-comment',
        comments: [{ id: 'linked-comment', paragraphIndex: null, parentId: null, content: 'This is the linked discussion.',
            createdAt: '2026-12-01T08:00:00Z', user: { id: 'other-reader', name: 'Other reader', avatarUrl: '' } }],
    });
    const drawer = page.getByRole('dialog', { name: 'Story discussions' });
    await expect(drawer.locator('[data-comment-id="linked-comment"]')).toBeFocused();
    await expect(drawer.getByText(/linked comment is no longer available/)).toHaveCount(0);
});

test('deep discussion replies stay readable on a narrow phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const comments = Array.from({ length: 11 }, (_, index) => ({
        id: `nested-${index}`, paragraphIndex: null, parentId: index ? `nested-${index - 1}` : null,
        content: index === 10 ? 'The last reply should have room for a full sentence.' : `Reply at level ${index}.`,
        createdAt: '2026-12-01T08:00:00Z', user: { id: 'other-reader', name: 'Other reader', avatarUrl: '' },
    }));
    await openDiscussionStory(page, { query: '?discussion=all&comment=nested-10', comments });
    const drawer = page.getByRole('dialog', { name: 'Story discussions' });
    const lastReply = drawer.locator('[data-comment-id="nested-10"]');
    await expect(lastReply).toBeFocused();
    const replyText = lastReply.getByText(comments[10].content);
    const bounds = await replyText.boundingBox();
    expect(bounds?.width ?? 0).toBeGreaterThan(185);
    const replyButton = lastReply.getByRole('button', { name: 'Reply', exact: true });
    await expect(replyButton).toBeVisible();
    await replyButton.click();
    await expect(lastReply.getByRole('textbox', { name: 'Reply to Other reader' })).toBeVisible();
});
