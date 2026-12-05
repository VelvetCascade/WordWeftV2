import { expect, test } from '@playwright/test';

test('a manual story attachment is not replaced when the search clears', async ({ page }) => {
    let resetRequests = 0;
    let selectedOther = false;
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
            const isOther = url.searchParams.get('q') === 'different';
            if (!isOther && selectedOther) resetRequests++;
            return route.fulfill({ json: [{
                bookId: isOther ? 'new-choice' : 'initial-story',
                title: isOther ? 'A different story' : 'The prefilled story',
                authorName: 'Fixture Writer', ageRating: 'ALL_AGES', coverUrl: '', owned: true,
                chapters: isOther ? [] : [{ id: 'one', title: 'Opening', index: 0 }],
            }] });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/community?compose=1&bookId=initial-story&chapterId=one');
    const editor = page.getByRole('dialog', { name: 'Create a post' });
    const attachment = editor.locator('.community-attached-summary');
    const search = editor.getByRole('searchbox', { name: 'Search published stories' });
    await expect(attachment).toContainText('The prefilled story');
    await expect(editor.getByRole('combobox', { name: 'Chapter (optional)' })).toHaveValue('one');
    await search.fill('different');
    await editor.getByRole('option', { name: /A different story/ }).click();
    await expect(attachment).toContainText('A different story');
    selectedOther = true;
    await search.clear();
    await expect.poll(() => resetRequests).toBe(1);
    await expect(editor.getByRole('option', { name: /The prefilled story/ })).toBeVisible();
    await expect(attachment).toContainText('A different story');
    await expect(editor.getByRole('combobox', { name: 'Chapter (optional)' })).toHaveValue('');
    await attachment.getByRole('button', { name: 'Remove' }).click();
    await expect(attachment).toHaveCount(0);
});
