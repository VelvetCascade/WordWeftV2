import { expect, test } from '@playwright/test';

test('a discussion leaves the Saved feed only after unsaving succeeds', async ({ page }) => {
    const reader = { id: 'saved-feed-reader', username: 'Fixture Reader', library: [], writtenBooks: [], following: [], hasSeenWritingDemo: true };
    const author = { id: 'saved-feed-writer', name: 'Fixture Writer', avatarUrl: '', badges: [], following: false };
    const post = { id: 'saved-discussion', title: 'A conversation worth keeping', body: 'Fixture discussion.',
        type: 'UPDATE', author, circle: { id: 'general', slug: 'general', name: 'General', rules: [] },
        status: 'ACTIVE', createdAt: '2026-12-01T12:00:00Z', contentWarnings: [], likeCount: 0, commentCount: 0, saved: true };
    let writes = 0;
    let feedReads = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'saved-community-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const path = url.pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: reader });
        if (path === '/api/community/me') return route.fulfill({ json: { interests: [], badges: [], joinedCircleIds: [], canModerate: false } });
        if (path === '/api/community/feed') {
            const savedMode = url.searchParams.get('mode') === 'saved';
            if (savedMode) feedReads++;
            return route.fulfill({ json: { items: savedMode && writes < 2 ? [post] : [], nextCursor: null } });
        }
        if (path === '/api/community/posts/' + post.id + '/save') {
            expect(route.request().method()).toBe('PUT');
            expect(route.request().postDataJSON()).toEqual({ active: false });
            if (++writes === 1) return route.fulfill({ status: 503, json: { message: 'Could not update your saved discussions.' } });
            return route.fulfill({ json: { ...post, saved: false } });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/community?mode=saved');
    const card = page.locator('.community-post').filter({ hasText: post.title });
    const saved = card.getByRole('button', { name: 'Saved', exact: true });
    await expect(saved).toHaveAttribute('aria-pressed', 'true');
    const initialReads = feedReads;
    await saved.click();
    await expect(card.getByRole('alert')).toHaveText('Could not update your saved discussions.');
    await expect(saved).toHaveAttribute('aria-pressed', 'true');
    await saved.click();
    await expect(card).toHaveCount(0, { timeout: 2500 });
    await expect(page.getByRole('heading', { name: 'Keep the conversations that stay with you.' })).toBeVisible();
    expect(feedReads).toBe(initialReads);
    expect(writes).toBe(2);
});
