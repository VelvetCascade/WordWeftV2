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

test('a reopened passage shows notes synced from another device without erasing a local draft', async ({ page }) => {
    let listRequests = 0;
    const deviceNotes = ['The first note.', 'Updated on another device.', 'A third device edit.'];
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'reader-passages-refresh-fixture');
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
        if (path === `/api/reading/passages/${story.id}` && route.request().method() === 'GET') {
            return route.fulfill({ json: [{
                id: 'river-note', bookId: story.id, chapterId: chapter.id, paragraphIndex: 0,
                quote: 'We reached the river before dawn.',
                note: deviceNotes[Math.min(listRequests++, deviceNotes.length - 1)],
            }] });
        }
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        if (path.startsWith('/api/reading/progress/')) return route.fulfill({ json: null });
        return route.fulfill({ json: [] });
    });

    await page.goto(chapterPath);
    const add = page.getByRole('button', { name: 'Save passage 1 or add a private note' });
    const tools = page.getByRole('dialog', { name: 'Passages & find' });
    const note = tools.getByRole('textbox', { name: 'Private note (optional)' });
    const open = async () => { await add.focus(); await page.keyboard.press('Enter'); };
    const close = () => tools.getByRole('button', { name: 'Close passage tools' }).click();

    await open();
    await expect(note).toHaveValue(deviceNotes[0]);
    await close();
    await open();
    await expect(tools.locator('.reader-saved-passage').getByText(deviceNotes[1], { exact: true })).toBeVisible();
    await expect(note).toHaveValue(deviceNotes[1], { timeout: 2500 });

    await note.fill('An unsaved edit on this device.');
    await close();
    await open();
    await expect(tools.locator('.reader-saved-passage').getByText(deviceNotes[2], { exact: true })).toBeVisible();
    await expect(note).toHaveValue('An unsaved edit on this device.');
    expect(listRequests).toBe(3);
});
