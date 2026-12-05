import { expect, test } from '@playwright/test';

test('a failed lookup retries loading a saved place instead of pretending a save failed', async ({ page }) => {
    const id = 'saved-place-retry-book';
    const chapter = 'opening';
    let ready = false;
    let reads = 0;
    let writes = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'saved-place-retry-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'saved-place-fixture-reader', username: 'Fixture Reader', avatarUrl: '',
            library: [], writtenBooks: [], following: [], hasSeenWritingDemo: true,
        } });
        if (path === '/api/books/' + id) return route.fulfill({ json: {
            id, title: 'A story with a remembered place', summary: 'A progress fixture.',
            author: { id: 'writer', name: 'Fixture Writer', avatarUrl: '' }, coverUrl: '', genres: [], tags: [],
            publicationStatus: 'published', readingStatus: 'Ongoing', ageRating: 'ALL_AGES',
            chapters: [{ id: chapter, title: 'Opening', status: 'published', wordCount: 100, viewCount: 0, likesCount: 0, commentCount: 0 }],
        } });
        if (path === '/api/books/' + id + '/chapters/' + chapter + '/content') return route.fulfill({ json: {
            bookId: id, bookTitle: 'A story with a remembered place', chapterId: chapter, chapterTitle: 'Opening',
            chapterIndex: 0, access: 'FULL', content: '<p>The chapter still opens.</p>', previewWordCount: 5, fullWordCount: 5,
        } });
        if (path === '/api/reading/progress/' + id) {
            if (route.request().method() === 'GET') {
                reads++;
                if (!ready) return route.fulfill({ status: 503, json: { message: 'The position could not be loaded.' } });
                return route.fulfill({ json: { overallProgress: 30, lastReadChapterId: chapter, lastReadChapterIndex: 0,
                    chapters: { [chapter]: { progress: 30, scrollPosition: 300 } } } });
            }
        }
        if (path.startsWith('/api/reading/progress') && route.request().method() !== 'GET') {
            writes++;
            return route.fulfill({ status: 204 });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });
    await page.goto('/book/' + id + '/chapter/' + chapter);
    await expect(page.locator('.reader-copy')).toContainText('The chapter still opens.');
    const retry = page.getByRole('button', { name: 'Retry loading your saved place' });
    await expect(retry).toBeVisible({ timeout: 2500 });
    await expect(page.getByRole('button', { name: 'Retry saving your place' })).toHaveCount(0);
    const before = reads;
    ready = true;
    // Trigger the control directly so the fixture is not scrolled before clicking.
    await retry.evaluate((button: HTMLButtonElement) => button.click());
    await expect.poll(() => reads).toBe(before + 1);
    await expect(page.locator('.reader-save-status')).not.toContainText('couldn’t be loaded');
    await expect(page.locator('.reader-copy')).toContainText('The chapter still opens.');
    expect(writes).toBe(0);
});
