import { expect, test } from '@playwright/test';

test('finishing an earlier opening’s reaction cannot unlock another in-flight reaction', async ({ page }) => {
    const card = (id: string, title: string) => ({
        bookId: id, chapterId: id + '-chapter', title, chapterTitle: 'Opening', authorId: 'fixture-hook-writer',
        authorName: 'Fixture Writer', coverUrl: '', genres: ['Mystery'], matchedGenres: [],
        likesCount: 0, liked: false, readingMinutes: 1, excerpt: 'The first line of this opening.',
    });
    const first = card('hook-first', 'The first opening');
    const second = card('hook-second', 'The second opening');
    const calls: string[] = [];
    const release = new Map<string, () => void>();
    const gates = new Map([first, second].map(item => [item.bookId, new Promise<void>(done => release.set(item.bookId, done))]));
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'hook-concurrency-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'hook-fixture-reader', username: 'Fixture Reader', library: [], following: [], writtenBooks: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/discovery/hooks') return route.fulfill({ json: { items: [first, second], tasteGenres: [], personalized: false } });
        const target = [first, second].find(item => path === `/api/books/${item.bookId}/chapters/${item.chapterId}/like`);
        if (target) {
            expect(route.request().method()).toBe('POST');
            calls.push(target.bookId);
            await gates.get(target.bookId);
            return route.fulfill({ json: { id: target.bookId, chapters: [{ id: target.chapterId, isLiked: true, likesCount: 1 }] } }).catch(() => {});
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    try {
        await page.goto('/hooks');
        await expect(page.getByRole('heading', { name: first.title })).toBeVisible();
        await page.getByRole('button', { name: 'Like this opening' }).click();
        await expect.poll(() => calls.length).toBe(1);
        await page.getByRole('button', { name: 'Not for me' }).click();
        await expect(page.getByRole('heading', { name: second.title })).toBeVisible();
        await page.getByRole('button', { name: 'Like this opening' }).click();
        await expect.poll(() => calls.length).toBe(2);
        const firstFinished = page.waitForResponse(response => response.url().includes('/hook-first/chapters/') && response.url().endsWith('/like'));
        release.get(first.bookId)?.();
        await firstFinished;
        await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
        const secondReaction = page.getByRole('button', { name: 'Unlike this opening' });
        await expect(secondReaction).toBeDisabled({ timeout: 2500 });
        release.get(second.bookId)?.();
        await expect(secondReaction).toBeEnabled();
        expect(calls).toEqual([first.bookId, second.bookId]);
    } finally {
        for (const done of release.values()) done();
    }
});
