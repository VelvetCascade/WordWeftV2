import { expect, test } from '@playwright/test';

test('a malformed genre catalog stays on the same page and can recover in place', async ({ page }) => {
    const title = 'A puzzle at the orchard';
    let attempts = 0;
    let healthy = false;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
        if (url.pathname === '/api/public/seo/catalog') {
            expect(url.searchParams.get('genre')).toBe('Mystery');
            expect(url.searchParams.get('page')).toBe('2');
            attempts++;
            if (!healthy) return route.fulfill({ json: { books: null, hasMore: true } });
            return route.fulfill({ json: {
                books: [{ id: 'orchard-puzzle', title, coverUrl: '', author: { id: 'fixture-author', name: 'Fixture Author' },
                    summary: 'A clue in the orchard.', genres: ['Mystery'], publicationStatus: 'published' }],
                hasMore: false,
            } });
        }
        return route.fulfill({ json: [] });
    });

    await page.goto('/genre/Mystery?page=2');
    const error = page.getByRole('alert').filter({ hasText: 'Stories couldn’t be loaded.' });
    await expect(error).toBeVisible({ timeout: 2500 });
    await expect(error.getByRole('link', { name: 'Previous page' })).toHaveAttribute('href', '/genre/Mystery');
    const requestsBeforeRetry = attempts;
    healthy = true;
    await error.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page).toHaveURL('/genre/Mystery?page=2');
    await expect(error).toHaveCount(0);
    expect(attempts).toBeGreaterThan(requestsBeforeRetry);
});
