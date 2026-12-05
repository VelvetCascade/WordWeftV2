import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'America/Los_Angeles' });

for (const badDate of [false, true]) {
    test(`profile join dates ${badDate ? 'do not invent a month for malformed legacy data' : 'keep their original calendar month'}`, async ({ page }) => {
        const user = { id: 'joined-profile-fixture', username: 'Fixture Member', avatarUrl: '', bio: 'A date fixture.',
            following: [], writtenBooks: [], library: [], joinDate: badDate ? ['bad', 12, 1] : '2026-12-01' };
        await page.addInitScript(() => {
            localStorage.setItem('wordweft_jwt', 'profile-date-fixture');
            localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
            localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
        });
        await page.route('**/api/**', route => {
            const path = new URL(route.request().url()).pathname;
            if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
            if (path === '/api/users/me') return route.fulfill({ json: user });
            if (path === '/api/users/public-month-fixture/profile') return route.fulfill({ json: {
                id: 'public-month-fixture', username: 'Public Fixture Writer',
                joinDate: badDate ? [2026, 2, 31] : [2026, 12, 1],
            } });
            if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
            if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
            if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
            return route.fulfill({ json: [] });
        });
        await page.goto('/profile');
        await expect(page.getByRole('heading', { name: user.username, level: 1 })).toBeVisible({ timeout: 3000 });
        if (badDate) await expect(page.getByText(/^Joined /)).toHaveCount(0);
        else await expect(page.getByText('Joined December 2026', { exact: true })).toBeVisible({ timeout: 2500 });

        await page.goto('/author/public-month-fixture');
        await expect(page.getByRole('heading', { name: 'Public Fixture Writer', level: 1 })).toBeVisible();
        if (badDate) await expect(page.getByText(/^Joined /)).toHaveCount(0);
        else await expect(page.getByText('Joined December 2026', { exact: true })).toBeVisible();
    });
}
