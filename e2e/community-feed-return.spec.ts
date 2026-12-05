import { expect, test } from '@playwright/test';

for (const failRestoredPage of [false, true]) {
    test(`returning to community ${failRestoredPage ? 'keeps prior posts and retries a failed page' : 'restores previously loaded posts'}`, async ({ page }) => {
        const author = { id: 'feed-writer', name: 'Fixture Writer', avatarUrl: '', badges: [], following: false };
        const circle = { id: 'general', slug: 'general', name: 'General', rules: [], description: 'Talk about reading.' };
        const post = (id: string, title: string) => ({
            id, title, body: 'A discussion fixture.', type: 'UPDATE', author, circle, status: 'ACTIVE',
            createdAt: '2026-12-01T12:00:00Z', contentWarnings: [], likeCount: 0, commentCount: 0,
        });
        const first = post('first-feed-post', 'The first conversation');
        const second = post('second-feed-post', 'The later conversation');
        let firstRequests = 0;
        let nextRequests = 0;
        let returning = false;
        await page.addInitScript(() => {
            localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
            localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
        });
        await page.route('**/api/**', route => {
            const url = new URL(route.request().url());
            const path = url.pathname;
            if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
            if (path === '/api/community/feed') {
                if (url.searchParams.get('cursor') === 'second-set') {
                    nextRequests++;
                    if (returning && failRestoredPage && nextRequests === 2) {
                        return route.fulfill({ status: 503, json: { message: 'The later conversations are unavailable.' } });
                    }
                    return route.fulfill({ json: { items: [first, second], nextCursor: null } });
                }
                firstRequests++;
                return route.fulfill({ json: { items: [first], nextCursor: 'second-set' } });
            }
            if (path === '/api/community/posts/' + second.id) return route.fulfill({ json: second });
            if (path === '/api/community/posts/' + second.id + '/comments') return route.fulfill({ json: { items: [], nextCursor: null } });
            return route.fulfill({ json: [] });
        });

        await page.goto('/community');
        const firstLink = page.getByRole('link', { name: first.title, exact: true });
        const secondLink = page.getByRole('link', { name: second.title, exact: true });
        await expect(firstLink).toBeVisible();
        await page.getByRole('button', { name: 'More conversations' }).click();
        await secondLink.click();
        await expect(page.getByRole('heading', { name: second.title })).toBeVisible();
        returning = true;
        await page.getByRole('button', { name: /Back to community|^Back$/ }).click();
        await expect(page).toHaveURL('/community');
        await expect(firstLink).toBeVisible();
        if (failRestoredPage) {
            const error = page.getByRole('alert').filter({ hasText: 'later conversations are unavailable' });
            await expect(error).toBeVisible({ timeout: 2500 });
            const before = firstRequests;
            await error.getByRole('button', { name: 'Try again' }).click();
            await expect(secondLink).toBeVisible();
            expect(firstRequests).toBe(before);
        } else {
            await expect(secondLink).toBeVisible({ timeout: 2500 });
        }
        await expect(firstLink).toHaveCount(1);
        expect(nextRequests).toBe(failRestoredPage ? 3 : 2);
    });
}
