import { expect, test } from '@playwright/test';

test('an unavailable story portfolio does not hide the author’s profile or public shelves', async ({ page }) => {
    const author = { id: 'author-recovery', username: 'The Lantern Writer', avatarUrl: '', bio: 'Stories from the mountains.',
        publicShelves: [{ id: 'shelf-one', name: 'Weekend reading', books: [] }] };
    const book = { id: 'lantern-story', title: 'Under the last lantern', coverUrl: '',
        author: { id: author.id, name: author.username, avatarUrl: '' }, genres: [], tags: [],
        readingStatus: 'Ongoing', publicationStatus: 'published', ageRating: 'ALL_AGES',
        chapters: [{ id: 'released', status: 'published', title: 'The opening' }] };
    let healthy = false;
    let profileRequests = 0;
    let booksRequests = 0;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === `/api/users/${author.id}/profile`) { profileRequests++; return route.fulfill({ json: author }); }
        if (path === `/api/books/author/${author.id}`) {
            booksRequests++;
            if (!healthy) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
            return route.fulfill({ json: [book] });
        }
        return route.fulfill({ json: [] });
    });
    await page.goto('/author/' + author.id);
    await expect(page.getByRole('heading', { name: author.username, exact: true })).toBeVisible({ timeout: 2500 });
    await expect(page.getByRole('region', { name: 'Public shelves' }).getByText(/Weekend reading/)).toBeVisible();
    const error = page.getByRole('alert').filter({ hasText: 'Published stories could not be loaded.' });
    await expect(error).toBeVisible();
    await expect(page.getByText('No published works yet')).toHaveCount(0);

    const previousProfiles = profileRequests;
    const previousBookRequests = booksRequests;
    healthy = true;
    await error.getByRole('button', { name: 'Retry published stories' }).click();
    await expect(page.getByRole('heading', { name: book.title })).toBeVisible();
    await expect(error).toHaveCount(0);
    expect(booksRequests).toBeGreaterThan(previousBookRequests);
    expect(profileRequests).toBe(previousProfiles);
});

test('the author profile shows the server’s confirmed follower count after following', async ({ page }) => {
    const first = { id: 'follow-first', username: 'The first writer', avatarUrl: '', followersCount: 2 };
    const second = { id: 'follow-second', username: 'The second writer', avatarUrl: '', followersCount: 4 };
    let firstRequested = false;
    let secondRequested = false;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'author-follow-race-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'fixture-reader', username: 'Test Reader', library: [], writtenBooks: [], following: [],
        } });
        if (path === '/api/users/' + first.id + '/profile') return route.fulfill({ json: first });
        if (path === '/api/users/' + second.id + '/profile') return route.fulfill({ json: second });
        if (path === '/api/users/' + first.id + '/follow' && route.request().method() === 'POST') {
            firstRequested = true;
            await pending;
            return route.fulfill({ status: 503, json: { message: 'The first follow failed' } });
        }
        if (path === '/api/users/' + second.id + '/follow' && route.request().method() === 'POST') {
            secondRequested = true;
            return route.fulfill({ json: { ...second, isFollowing: true, followersCount: 8 } });
        }
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    try {
        await page.goto('/author/' + first.id);
        await expect(page.getByRole('heading', { name: first.username, exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Follow', exact: true }).click();
        await expect.poll(() => firstRequested).toBe(true);

        await page.evaluate(path => { location.hash = path; }, '/author/' + second.id);
        const current = page.getByRole('heading', { name: second.username, exact: true });
        await expect(current).toBeVisible();
        await page.getByRole('button', { name: 'Follow', exact: true }).click({ timeout: 2500 });
        await expect.poll(() => secondRequested).toBe(true);
        const failedOldFollow = page.waitForResponse(response => response.url().endsWith('/' + first.id + '/follow'));
        release();
        await failedOldFollow;
        await expect(current).toBeVisible();
        await expect(page.getByRole('button', { name: 'Following', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: '8 Followers', exact: true })).toBeVisible({ timeout: 2500 });
        await expect(page.getByText('The first follow failed', { exact: true })).toHaveCount(0);
    } finally {
        release();
    }
});
