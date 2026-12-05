import { expect, test } from '@playwright/test';

test('a failed community attachment lookup can retry without touching the post draft', async ({ page }) => {
    let attachmentRequests = 0;
    let ready = false;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'community-attachment-recovery-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const path = url.pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'attachment-recovery-writer', username: 'Fixture Writer', library: [], following: [], writtenBooks: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/community/circles') return route.fulfill({ json: [{
            id: 'general', slug: 'general', name: 'General', description: 'Talk about books.', rules: [],
            memberCount: 1, official: true, joined: true, allowedPostTypes: ['UPDATE'],
        }] });
        if (path === '/api/community/me') return route.fulfill({ json: { interests: [], badges: [], joinedCircleIds: ['general'], canModerate: false } });
        if (path === '/api/community/feed') return route.fulfill({ json: { items: [], nextCursor: null } });
        if (path === '/api/community/attachments') {
            if (url.searchParams.get('q') !== 'river') return route.fulfill({ json: [] });
            attachmentRequests++;
            if (!ready) return route.fulfill({ status: 503, json: { message: 'Stories could not be searched.' } });
            return route.fulfill({ json: [{
                bookId: 'retry-river-tale', title: 'A river tale', authorName: 'Fixture Writer',
                ageRating: 'ALL_AGES', coverUrl: '', owned: true, chapters: [],
            }] });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/community');
    await page.getByRole('button', { name: /What are you reading or writing/ }).click();
    const editor = page.getByRole('dialog', { name: 'Create a post' });
    const draft = editor.getByRole('textbox', { name: /Your post/ });
    const search = editor.getByRole('searchbox', { name: 'Search published stories' });
    await draft.fill('My unsent note about the river.');
    await search.fill('river');
    await expect(editor.getByRole('alert')).toContainText('Stories could not be searched.');
    const retry = editor.getByRole('button', { name: 'Retry story search' });
    await expect(retry).toBeVisible({ timeout: 2500 });
    ready = true;
    await retry.click();
    await editor.getByRole('option', { name: /A river tale/ }).click();
    await expect(editor.getByText('Attached to this post')).toBeVisible();
    await expect(draft).toHaveValue('My unsent note about the river.');
    await expect(search).toHaveValue('river');
    expect(attachmentRequests).toBe(2);
});
