import { expect, test } from '@playwright/test';

for (const surface of ['preview', 'page'] as const) {
    test(`a comment notification in the ${surface} opens its exact chapter discussion`, async ({ page }) => {
        const user = { id: 'notification-reply-reader', username: 'Fixture Reader', avatarUrl: '', library: [], writtenBooks: [], following: [] };
        const book = { id: 'notification-story', title: 'The orchard path', summary: 'A discussion fixture.',
            author: { id: 'writer', name: 'Fixture Writer', avatarUrl: '' }, coverUrl: '', genres: [], tags: [],
            readingStatus: 'Ongoing', publicationStatus: 'published', ageRating: 'ALL_AGES',
            chapters: [{ id: 'notification-chapter', title: 'The turning', status: 'published', wordCount: 100 }] };
        const chapter = book.chapters[0];
        const comment = { id: 'notification-comment', parentId: null, paragraphIndex: null, content: 'Did you notice the lantern?',
            createdAt: '2026-12-04T12:00:00Z', user: { id: 'other-reader', name: 'Other reader', avatarUrl: '' } };
        const notice = { id: 'comment-notification', type: 'COMMENT_REPLY', entityType: 'CHAPTER', entityId: chapter.id,
            read: false, message: 'replied to your comment', createdAt: comment.createdAt,
            metadata: { bookId: book.id, chapterId: chapter.id, commentId: comment.id, actorName: comment.user.name } };
        let acknowledged = false;
        await page.addInitScript(() => {
            localStorage.setItem('wordweft_jwt', 'notification-discussion-fixture');
            localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
            localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
        });
        await page.route('**/api/**', route => {
            const path = new URL(route.request().url()).pathname;
            if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
            if (path === '/api/users/me') return route.fulfill({ json: user });
            if (path === '/api/notifications/unread-count') return route.fulfill({ json: { count: 1 } });
            if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
            if (path === '/api/notifications') return route.fulfill({ json: { notifications: [notice], hasNext: false } });
            if (path === '/api/notifications/' + notice.id + '/read') { acknowledged = true; return route.fulfill({ json: { success: true } }); }
            if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
            if (path.endsWith('/content')) return route.fulfill({ json: { bookId: book.id, chapterId: chapter.id, chapterTitle: chapter.title,
                chapterIndex: 0, access: 'FULL', content: '<p>A lantern swung in the wind.</p>', fullWordCount: 100, previewWordCount: 100 } });
            if (path.endsWith('/comments')) return route.fulfill({ json: [comment] });
            if (path.startsWith('/api/reading/progress/')) return route.fulfill({ json: null });
            if (path === '/api/books') return route.fulfill({ json: { content: [], hasMore: false, totalElements: 0 } });
            return route.fulfill({ json: [] });
        });

        await page.goto(surface === 'preview' ? '/category' : '/notifications');
        if (surface === 'preview') {
            await page.getByRole('button', { name: 'Notifications', exact: true }).click();
            await page.getByRole('dialog', { name: 'Notification preview' }).getByRole('button', { name: /replied to your comment/i }).click();
        } else {
            await page.getByRole('tab', { name: 'Social', exact: true }).click();
            await page.getByRole('textbox', { name: 'Search notifications' }).fill('replied');
            await page.getByRole('button', { name: /replied to your comment/i }).click();
        }
        const comments = page.getByRole('dialog', { name: 'Story discussions' });
        await expect(comments.locator('[data-comment-id="notification-comment"]')).toBeFocused({ timeout: 4000 });
        await expect(page).toHaveURL(new RegExp('/book/' + book.id + '/chapter/' + chapter.id));
        expect(acknowledged).toBe(true);
        if (surface === 'page') {
            await page.goBack();
            await expect(page).toHaveURL('/notifications');
            await expect(page.getByRole('tab', { name: 'Social', exact: true })).toHaveAttribute('aria-selected', 'true', { timeout: 2500 });
            await expect(page.getByRole('textbox', { name: 'Search notifications' })).toHaveValue('replied');
        }
    });
}
