import { expect, test } from '@playwright/test';

test('old profile links still point to the correct external site', async ({ page }) => {
    const user = { id: 'profile-links-fixture', username: 'Link Fixture Member', avatarUrl: '', bio: 'A link fixture.',
        website: 'HTTPS://portfolio.example.test/writing',
        socials: { twitter: 'x.com/fixture_writer', instagram: 'https://instagram.com/fixture.writer', threads: 'mailto:legacy@example.test' },
        following: [], writtenBooks: [], library: [], hasSeenWritingDemo: true };
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'profile-links-fixture-token');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: user });
        if (path === '/api/users/' + user.id + '/profile') return route.fulfill({ json: user });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/profile');
    await expect(page.getByRole('heading', { name: user.username, level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open Twitter profile' })).toHaveAttribute('href', 'https://x.com/fixture_writer', { timeout: 2500 });
    await expect(page.getByRole('link', { name: 'portfolio.example.test/writing' })).toHaveAttribute('href', 'https://portfolio.example.test/writing');
    await expect(page.getByRole('link', { name: 'Open Threads profile' })).toHaveCount(0);

    await page.goto('/author/' + user.id);
    await expect(page.getByRole('heading', { name: user.username, level: 1 })).toBeVisible();
    await expect(page.locator('a[title="Twitter / X"]')).toHaveAttribute('href', 'https://x.com/fixture_writer');
    await expect(page.locator('a[title="Instagram"]')).toHaveAttribute('href', 'https://instagram.com/fixture.writer');
    await expect(page.locator('a[title="Threads"]')).toHaveCount(0);
});
