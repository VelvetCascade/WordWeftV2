import { expect, test } from '@playwright/test';

test('favorite genres can reload without discarding an unsaved preference', async ({ page }) => {
    const viewer = { id: 'genre-settings-viewer', username: 'Fixture Reader', avatarUrl: '', library: [], writtenBooks: [],
        following: [], favoriteGenres: ['Fantasy', 'Adventure'] };
    let healthy = false;
    let genreRequests = 0;
    let profileRequests = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'settings-genre-recovery-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') { profileRequests++; return route.fulfill({ json: viewer }); }
        if (path === '/api/books/genres') {
            genreRequests++;
            if (!healthy) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
            return route.fulfill({ json: ['Adventure', 'Fantasy', 'Mystery'] });
        }
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/edit-profile');
    await page.getByRole('button', { name: "Story preferences", exact: true }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'Genres could not be loaded.' });
    await expect(alert).toBeVisible();
    await page.getByRole('button', { name: 'Remove Fantasy from favorites' }).click();
    const retry = alert.getByRole('button', { name: 'Retry genres' });
    await expect(retry).toBeVisible({ timeout: 2500 });
    await expect(page.getByText('No genres match your search.')).toHaveCount(0);
    const beforeProfiles = profileRequests;
    const beforeGenres = genreRequests;
    healthy = true;
    await retry.click();
    await expect(page.getByRole('button', { name: 'Mystery', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Fantasy from favorites' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove Adventure from favorites' })).toBeVisible();
    await expect(alert).toHaveCount(0);
    expect(profileRequests).toBe(beforeProfiles);
    expect(genreRequests).toBeGreaterThan(beforeGenres);
});
