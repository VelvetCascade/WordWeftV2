import { expect, test } from '@playwright/test';

test('skipping an opening with the keyboard moves focus to the next preview', async ({ page }) => {
    const card = (id: string, title: string) => ({
        bookId: id, chapterId: id + '-chapter', title, chapterTitle: 'Opening', authorId: 'fixture-reader',
        authorName: 'Fixture Writer', genres: ['Mystery'], matchedGenres: [], coverUrl: '',
        likesCount: 0, liked: false, readingMinutes: 1, excerpt: 'A new opening comes into view.',
    });
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/discovery/hooks') return route.fulfill({ json: { items: [
            card('keyboard-first', 'The keyboard’s first opening'),
            card('keyboard-second', 'The keyboard’s second opening'),
            card('keyboard-third', 'The keyboard’s third opening'),
        ], tasteGenres: [], personalized: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/hooks');
    const skip = page.getByRole('button', { name: 'Not for me' });
    await skip.press('Enter');
    const second = page.getByRole('article', { name: /The keyboard’s second opening/ });
    await expect(second).toBeFocused({ timeout: 2500 });
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('article', { name: /The keyboard’s third opening/ })).toBeFocused();
});
