import { expect, test } from '@playwright/test';

test('typing while a community comment is sending keeps the next draft', async ({ page }) => {
    const author = { id: 'comment-draft-writer', name: 'Fixture Writer', avatarUrl: '', badges: [], following: false };
    const post = { id: 'comment-draft-story', title: 'A conversation about feedback', body: 'Fixture discussion.',
        type: 'UPDATE', author, circle: { id: 'general', slug: 'general', name: 'General', rules: [] },
        status: 'ACTIVE', createdAt: '2026-12-01T12:00:00Z', contentWarnings: [], likeCount: 0, commentCount: 0 };
    const sent = 'The first comment.';
    const next = 'A different thought I am still writing.';
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let writes = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'community-comment-draft-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'comment-draft-reader', username: 'Fixture Reader', following: [], writtenBooks: [], library: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/community/posts/' + post.id) return route.fulfill({ json: post });
        if (path === '/api/community/posts/' + post.id + '/comments') {
            if (route.request().method() !== 'POST') return route.fulfill({ json: { items: [], nextCursor: null } });
            writes++;
            expect(route.request().postDataJSON()).toEqual({ body: sent });
            await gate;
            return route.fulfill({ json: {
                id: 'confirmed-comment', body: sent, author: { ...author, id: 'comment-draft-reader' }, postId: post.id,
                parentCommentId: null, status: 'ACTIVE', createdAt: '2026-12-01T12:00:00Z', likeCount: 0,
            } }).catch(() => {});
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    try {
        await page.goto('/community/post/' + post.id);
        const composer = page.getByRole('textbox', { name: /Add your voice/ });
        await composer.fill(sent);
        await page.getByRole('button', { name: 'Post comment' }).click();
        await expect.poll(() => writes).toBe(1);
        await composer.fill(next);
        release();
        await expect(page.getByText(sent, { exact: true })).toBeVisible();
        await expect(composer).toHaveValue(next, { timeout: 2500 });
        await expect(page.getByRole('status').filter({ hasText: 'Your newer draft is still here.' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Post comment' })).toBeEnabled();
        expect(writes).toBe(1);
    } finally {
        release();
    }
});
