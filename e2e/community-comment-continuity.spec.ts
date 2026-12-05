import { expect, test } from '@playwright/test';

for (const failedFirstRead of [false, true]) {
test(`a newly posted community reply survives ${failedFirstRead ? 'a failed first read and retry' : 'the older comments response'}`, async ({ page }) => {
    const author = { id: 'comment-fixture-writer', name: 'Fixture Writer', avatarUrl: '', badges: [], following: false };
    const post = { id: 'comment-continuity-story', title: 'A conversation about chapters', body: 'Fixture discussion.',
        type: 'UPDATE', author, circle: { id: 'general', slug: 'general', name: 'General', rules: [] },
        status: 'ACTIVE', createdAt: '2026-12-01T12:00:00Z', contentWarnings: [], likeCount: 0, commentCount: 1 };
    const comment = (id: string, body: string, writer = author) => ({
        id, body, author: writer, postId: post.id, parentCommentId: null, status: 'ACTIVE',
        createdAt: '2026-12-01T12:00:00Z', likeCount: 0,
    });
    const older = comment('older-comment', 'An earlier thought.');
    const added = comment('new-comment', 'Something I just wrote.', { ...author, id: 'comment-fixture-reader' });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let reads = 0;
    let recover = false;
    let writes = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'community-comment-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'comment-fixture-reader', username: 'Fixture Reader', following: [], writtenBooks: [], library: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/community/posts/' + post.id) return route.fulfill({ json: post });
        if (path === '/api/community/posts/' + post.id + '/comments') {
            if (route.request().method() === 'POST') {
                writes++;
                expect(route.request().postDataJSON()).toEqual({ body: added.body });
                return route.fulfill({ json: added });
            }
            reads++;
            await gate;
            if (failedFirstRead && !recover) return route.fulfill({ status: 503, json: { message: 'The conversation is unavailable.' } }).catch(() => {});
            return route.fulfill({ json: { items: [older], nextCursor: null } }).catch(() => {});
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    try {
        await page.goto('/community/post/' + post.id);
        await expect.poll(() => reads).toBeGreaterThan(0);
        const composer = page.getByRole('textbox', { name: /Add your voice/ });
        await composer.fill(added.body);
        await page.getByRole('button', { name: 'Post comment' }).click();
        await expect(composer).toBeEmpty();
        release();
        if (failedFirstRead) {
            const error = page.getByRole('alert').filter({ hasText: 'The conversation is unavailable.' });
            await expect(error).toBeVisible();
            await expect(page.getByText(added.body, { exact: true })).toBeVisible();
            recover = true;
            await error.getByRole('button', { name: 'Try again' }).click();
        }
        await expect(page.getByText(older.body, { exact: true })).toBeVisible();
        await expect(page.getByText(added.body, { exact: true })).toBeVisible({ timeout: 2500 });
        await expect(page.getByText(added.body, { exact: true })).toHaveCount(1);
        expect(writes).toBe(1);
    } finally {
        release();
    }
});
}
