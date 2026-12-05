import { expect, test } from '@playwright/test';

test('a draft can finish saving without pulling the writer back after they leave the form', async ({ page }) => {
    const viewer = { id: 'detached-draft-writer', username: 'Fixture Writer', avatarUrl: '', library: [], writtenBooks: [],
        following: [], hasSeenWritingDemo: true };
    const draft = { id: 'detached-draft', title: 'The unfinished bridge', publicationStatus: 'draft',
        ageRating: 'ALL_AGES', readingStatus: 'Ongoing', coverUrl: '', chapters: [], genres: [], tags: [],
        author: { id: viewer.id, name: viewer.username, avatarUrl: '' } };
    let requested = false;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'detached-draft-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: viewer });
        if (path === '/api/books' && route.request().method() === 'POST') {
            requested = true;
            await pending;
            return route.fulfill({ json: { ...viewer, createdBookId: draft.id, writtenBooks: [draft] } });
        }
        if (path === '/api/books/' + draft.id) return route.fulfill({ json: draft });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    try {
        await page.goto('/write/book/create');
        await page.getByLabel('Story title').fill(draft.title);
        await page.getByRole('button', { name: 'Save as draft' }).click();
        await expect.poll(() => requested).toBe(true);
        await page.getByRole('link', { name: 'Overview', exact: true }).click();
        await expect(page).toHaveURL('/write');
        const finished = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/books');
        release();
        await finished;
        await expect(page.getByRole('link', { name: draft.title, exact: true })).toBeVisible();
        await expect(page).toHaveURL('/write');
    } finally {
        release();
    }
});
