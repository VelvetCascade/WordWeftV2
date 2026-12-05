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

test('retrying the same draft keeps its request ID but changing the draft makes a new one', async ({ page }) => {
    const viewer = { id: 'create-retry-writer', username: 'Fixture Writer', avatarUrl: '', library: [], writtenBooks: [],
        following: [], hasSeenWritingDemo: true };
    const sent: { id: string | null; title: string }[] = [];
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'create-retry-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
        if (url.pathname === '/api/users/me') return route.fulfill({ json: viewer });
        if (url.pathname === '/api/books' && route.request().method() === 'POST') {
            sent.push({ id: url.searchParams.get('draftRequestId'), title: route.request().postDataJSON().title });
            return route.fulfill({ status: 503, json: { message: 'Draft could not be saved.' } });
        }
        if (url.pathname === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (url.pathname === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (url.pathname === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/write/book/create');
    const title = page.getByLabel('Story title');
    const save = page.getByRole('button', { name: 'Save as draft' });
    const error = page.getByRole('alert').filter({ hasText: 'Draft could not be saved.' });
    await title.fill('My first title');
    await save.click();
    await expect(error).toBeVisible();
    await save.click();
    await expect.poll(() => sent.length).toBe(2);
    await expect(error).toBeVisible();
    await title.fill('A different title');
    await save.click();
    await expect.poll(() => sent.length).toBe(3);
    expect(sent[0].id).toBeTruthy();
    expect(sent[1].id).toBe(sent[0].id);
    expect(sent[2].id).not.toBe(sent[0].id);
    expect(sent.map(request => request.title)).toEqual(['My first title', 'My first title', 'A different title']);
});
