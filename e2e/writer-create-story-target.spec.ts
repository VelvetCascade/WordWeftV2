import { expect, test } from '@playwright/test';

for (const explicit of [true, false]) {
    test(`creating a story ${explicit ? 'opens the server-confirmed draft' : 'does not guess between identical legacy drafts'}`, async ({ page }) => {
        const viewer = { id: 'new-story-viewer', username: 'Fixture Writer', avatarUrl: '', library: [], writtenBooks: [],
            following: [], hasSeenWritingDemo: true };
        const title = 'The lantern on the ridge';
        const unrelated = { id: 'other-tab-draft', title: explicit ? 'Draft from another tab' : title,
            publicationStatus: 'draft', ageRating: 'ALL_AGES', readingStatus: 'Ongoing',
            coverUrl: '', chapters: [], genres: [], tags: [], author: { id: viewer.id, name: viewer.username, avatarUrl: '' } };
        const created = { ...unrelated, id: 'confirmed-new-draft', title };
        let creates = 0;
        await page.addInitScript(() => {
            localStorage.setItem('wordweft_jwt', 'new-story-fixture');
            localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
            localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
        });
        await page.route('**/api/**', route => {
            const path = new URL(route.request().url()).pathname;
            if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
            if (path === '/api/users/me') return route.fulfill({ json: viewer });
            if (path === '/api/books' && route.request().method() === 'POST') {
                creates++;
                expect(route.request().postDataJSON().title).toBe(title);
                return route.fulfill({ json: { ...viewer, writtenBooks: [unrelated, created],
                    ...(explicit ? { createdBookId: created.id } : {}) } });
            }
            if (path === '/api/books/' + created.id) return route.fulfill({ json: created });
            if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
            if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
            if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
            return route.fulfill({ json: [] });
        });

        await page.goto('/write/book/create');
        await page.getByLabel('Story title').fill(title);
        await page.getByRole('button', { name: 'Save as draft' }).click();
        await expect(page).toHaveURL(explicit ? '/write/book/' + created.id + '/manage' : '/write', { timeout: 4000 });
        expect(creates).toBe(1);
    });
}
