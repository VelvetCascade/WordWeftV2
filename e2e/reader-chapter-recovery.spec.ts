import { test, expect } from './fixtures';

const story = {
    id: 'reader-retry-story', title: 'The River Crossing', summary: 'A story about crossing the river.',
    author: { id: 'reader-retry-author', name: 'Test Author', avatarUrl: '/favicon.svg', bio: '' },
    coverUrl: '/favicon.svg', genres: ['Fantasy'], tags: [], publicationStatus: 'published',
    readingStatus: 'Ongoing', ageRating: 'ALL_AGES', rating: 0, reviewsCount: 0,
    viewCount: 0, likesCount: 0, commentCount: 0,
    chapters: [{
        id: 'reader-retry-chapter', title: 'At the River', status: 'published',
        wordCount: 100, viewCount: 0, likesCount: 0, commentCount: 0,
        isLiked: false, contentWarnings: [],
    }],
};
const bookPath = `/book/${story.id}`;
const chapter = story.chapters[0];
const chapterPath = `${bookPath}/chapter/${chapter.id}`;
const contentPath = `/api/books/${story.id}/chapters/${chapter.id}/content`;

test('a chapter can be retried in place after an unavailable response', async ({ page }) => {
    let attempts = 0;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === `/api/books/${story.id}`) return route.fulfill({ json: story });
        if (path === contentPath) {
            if (++attempts === 1) return route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } });
            return route.fulfill({ json: {
                bookId: story.id, bookTitle: story.title, chapterId: chapter.id, chapterTitle: chapter.title,
                chapterIndex: 0, access: 'FULL', content: '<p>We reached the river before dawn.</p>',
                previewWordCount: 100, fullWordCount: 100,
            } });
        }
        return route.fulfill({ json: [] });
    });

    await page.goto(chapterPath);
    await expect(page.getByRole('heading', { name: 'This chapter could not be loaded' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Return to story' })).toHaveAttribute('href', bookPath);
    const urlBeforeRetry = page.url();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: chapter.title, exact: true })).toBeVisible();
    await expect(page.locator('.reader-copy')).toContainText('We reached the river before dawn.');
    expect(page.url()).toBe(urlBeforeRetry);
    expect(attempts).toBe(2);
});

test('saved passages recover without claiming the list is empty or leaving an old error', async ({ page }) => {
    let passageRequests = 0;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'reader-passages-retry-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'fixture-reader', username: 'Test Reader', library: [], writtenBooks: [], following: [],
        } });
        if (path === `/api/books/${story.id}`) return route.fulfill({ json: story });
        if (path === contentPath) return route.fulfill({ json: {
            bookId: story.id, bookTitle: story.title, chapterId: chapter.id, chapterTitle: chapter.title,
            chapterIndex: 0, access: 'FULL', content: '<p>We reached the river before dawn.</p>',
            previewWordCount: 100, fullWordCount: 100,
        } });
        if (path === `/api/reading/passages/${story.id}`) {
            if (++passageRequests === 1) return route.fulfill({ status: 503, json: { message: 'Unavailable' } });
            return route.fulfill({ json: [{
                id: 'river-bookmark', bookId: story.id, chapterId: chapter.id, paragraphIndex: 0,
                quote: 'We reached the river before dawn.', note: 'Remember this line.',
            }] });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        if (path.startsWith('/api/reading/progress/')) return route.fulfill({ json: null });
        return route.fulfill({ json: [] });
    });

    await page.goto(chapterPath);
    await expect(page.locator('.reader-copy')).toContainText('We reached the river before dawn.');
    await page.getByRole('button', { name: /^Open saved passages/ }).click();
    const tools = page.getByRole('dialog', { name: 'Passages & find' });
    const loadError = tools.getByRole('alert').filter({ hasText: 'Saved passages could not be loaded.' });
    await expect(loadError).toBeVisible();
    await expect(tools.getByText(/Use the bookmark beside a passage/)).toHaveCount(0);
    await loadError.getByRole('button', { name: 'Reload saved passages' }).click();
    await expect(tools.getByText('Remember this line.')).toBeVisible();
    await expect(loadError).toHaveCount(0, { timeout: 2000 });
    expect(passageRequests).toBe(2);
});

test('a late saved-passage list cannot hide a note just saved online', async ({ page }) => {
    let releaseList!: () => void;
    const delayedList = new Promise<void>(resolve => { releaseList = resolve; });
    const oldBookmark = {
        id: 'earlier-bookmark', bookId: story.id, chapterId: chapter.id, paragraphIndex: 1,
        quote: 'The old ferry was gone.', note: 'An older note.',
    };
    const newBookmark = {
        id: 'current-bookmark', bookId: story.id, chapterId: chapter.id, paragraphIndex: 0,
        quote: 'We reached the river before dawn.', note: 'My new private note.',
    };
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'reader-passages-race-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: {
            id: 'fixture-reader', username: 'Test Reader', library: [], writtenBooks: [], following: [],
        } });
        if (path === `/api/books/${story.id}`) return route.fulfill({ json: story });
        if (path === contentPath) return route.fulfill({ json: {
            bookId: story.id, bookTitle: story.title, chapterId: chapter.id, chapterTitle: chapter.title,
            chapterIndex: 0, access: 'FULL', content: '<p>We reached the river before dawn.</p><p>The old ferry was gone.</p>',
            previewWordCount: 100, fullWordCount: 100,
        } });
        if (path === `/api/reading/passages/${story.id}` && route.request().method() === 'GET') {
            await delayedList;
            return route.fulfill({ json: [oldBookmark] });
        }
        if (path === `/api/reading/passages/${story.id}/${chapter.id}/0` && route.request().method() === 'PUT') {
            expect(route.request().postDataJSON()).toEqual({ note: newBookmark.note });
            return route.fulfill({ json: newBookmark });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        if (path.startsWith('/api/reading/progress/')) return route.fulfill({ json: null });
        return route.fulfill({ json: [] });
    });

    try {
        await page.goto(chapterPath);
        const add = page.getByRole('button', { name: 'Save passage 1 or add a private note' });
        await add.focus();
        await page.keyboard.press('Enter');
        const tools = page.getByRole('dialog', { name: 'Passages & find' });
        await expect(tools.getByText('Loading your private passages…')).toBeVisible();
        await tools.getByRole('textbox', { name: 'Private note (optional)' }).fill(newBookmark.note);
        await tools.getByRole('button', { name: 'Save passage online' }).click();
        await expect(tools.getByText(/Saved online · Only you/)).toBeVisible();
        releaseList();
        await expect(tools.getByText(oldBookmark.note)).toBeVisible();
        await expect(tools.locator('.reader-saved-passage').getByText(newBookmark.note, { exact: true })).toBeVisible({ timeout: 2500 });
        await expect(tools.getByRole('button', { name: 'Update saved passage' })).toBeVisible();
    } finally {
        releaseList();
    }
});
