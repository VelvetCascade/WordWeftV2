import { expect, test } from '@playwright/test';

test('an older settings draft keeps local edits without restoring outdated public visibility', async ({ page }) => {
    const viewer = { id: 'settings-rebase-viewer', username: 'Fixture Reader', avatarUrl: '', bio: 'The last saved bio.',
        library: [], writtenBooks: [], following: [], favoriteGenres: ['Mystery'], publicReadingStats: false };
    const oldServer = { name: viewer.username, avatarUrl: '', avatarFileId: null, bio: viewer.bio, location: '', website: '',
        dateOfBirth: '', allowMatureContent: false, publicReadingStats: true,
        twitter: '', instagram: '', threads: '', selectedGenres: ['Fantasy'] };
    let payload: { bio?: string; publicReadingStats?: boolean; favoriteGenres?: string[] } | undefined;
    await page.addInitScript(({ previous, userId }) => {
        localStorage.setItem('wordweft_jwt', 'settings-rebase-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
        if (location.pathname === '/edit-profile') history.replaceState({
            ...history.state,
            wordWeftSettings: {
                userId, activeSection: 'security', genreSearch: '', lastSavedState: JSON.stringify(previous),
                draft: { ...previous, bio: 'My unsaved writing bio.' },
            },
        }, '');
    }, { previous: oldServer, userId: viewer.id });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: viewer });
        if (path === '/api/users/profile' && route.request().method() === 'PUT') {
            payload = route.request().postDataJSON();
            return route.fulfill({ json: { ...viewer, ...payload } });
        }
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/edit-profile');
    await page.getByRole('button', { name: 'Privacy and security', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: /Show reading statistics on my public profile/ })).not.toBeChecked({ timeout: 2500 });
    await page.getByRole('button', { name: 'Save profile changes', exact: true }).click();
    await expect.poll(() => payload).toEqual({ bio: 'My unsaved writing bio.' });
    await expect(page.getByRole('checkbox', { name: /Show reading statistics on my public profile/ })).not.toBeChecked();
});
