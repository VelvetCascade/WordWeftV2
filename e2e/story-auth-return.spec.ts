import { expect, test } from '@playwright/test';

for (const entry of ['bookmark', 'review', 'abandoned bookmark'] as const) {
    test(entry === 'abandoned bookmark' ? 'a later unrelated sign-in does not return to an abandoned story action' : `signing in from a story ${entry} returns to that story`, async ({ page }) => {
        const id = 'story-auth-return-fixture';
        const token = 'story-auth-return-fixture-token';
        const user = { id: 'story-auth-reader', username: 'Fixture Reader', email: 'reader@example.test',
            avatarUrl: '', library: [], writtenBooks: [], following: [], hasSeenWritingDemo: true };
        const book = { id, title: 'A familiar story', summary: 'Mocked story details.',
            author: { id: 'story-auth-writer', name: 'Fixture Writer', avatarUrl: '' }, coverUrl: '',
            genres: [], tags: [], chapters: [], publicationStatus: 'published', readingStatus: 'Ongoing',
            ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0, viewCount: 0, likesCount: 0, commentCount: 0 };
        await page.addInitScript(() => {
            localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
            localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
        });
        await page.route('https://accounts.google.com/**', route => route.abort());
        await page.route('**/api/**', route => {
            const path = new URL(route.request().url()).pathname;
            if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
            if (path === '/api/auth/login') return route.fulfill({ json: { token } });
            if (path === '/api/users/me') return route.fulfill({ json: user });
            if (path === '/api/books/' + id) return route.fulfill({ json: book });
            if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
            if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
            if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
            return route.fulfill({ json: [] });
        });
        await page.goto('/book/' + id);
        if (entry === 'review') {
            await page.getByRole('button', { name: 'Reviews', exact: true }).click();
            await page.getByRole('button', { name: 'Sign in to review' }).click();
        } else {
            await page.getByRole('button', { name: 'Bookmark this book' }).click();
        }
        await expect(page.getByRole('heading', { name: 'Welcome back', exact: true })).toBeVisible();
        if (entry === 'abandoned bookmark') {
            await page.goBack();
            await expect(page).toHaveURL('/book/' + id);
            await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Sign in', exact: true }).click();
        }
        await page.getByLabel('Email Address', { exact: true }).fill(user.email);
        await page.getByLabel('Password', { exact: true }).fill('FixturePassword1!');
        await page.getByRole('button', { name: /^sign in$/i }).click();
        if (entry === 'abandoned bookmark') {
            await expect(page).toHaveURL('/home', { timeout: 3000 });
        } else {
            await expect(page).toHaveURL('/book/' + id, { timeout: 3000 });
            await expect(page.getByRole('heading', { name: book.title, level: 1 })).toBeVisible();
            if (entry === 'review') {
                await expect(page.getByRole('button', { name: 'Reviews', exact: true })).toHaveAttribute('aria-pressed', 'true');
                await expect(page.getByRole('button', { name: 'Write a review' })).toBeVisible();
            }
        }
    });
}
