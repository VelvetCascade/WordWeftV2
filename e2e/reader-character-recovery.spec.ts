import { expect, test } from '@playwright/test';

test('a character mention can recover from a failed lookup without reloading the chapter', async ({ page }) => {
    const book = { id: 'characters-retry-fixture', title: 'A cast worth knowing', summary: 'A character fixture.',
        author: { id: 'character-writer', name: 'Fixture Writer', avatarUrl: '' }, genres: [], tags: [], coverUrl: '',
        ageRating: 'ALL_AGES', publicationStatus: 'published', readingStatus: 'Ongoing', chapters: [
            { id: 'opening', title: 'The opening', status: 'published', wordCount: 120, likesCount: 0, viewCount: 0, commentCount: 0 },
        ] };
    let bookReads = 0;
    let chapterReads = 0;
    let characterReads = 0;
    let allowCharacters = false;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const path = url.pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/books/' + book.id) { bookReads++; return route.fulfill({ json: book }); }
        if (path === '/api/books/' + book.id + '/chapters/opening/content') {
            chapterReads++;
            return route.fulfill({ json: {
                bookId: book.id, bookTitle: book.title, chapterId: 'opening', chapterTitle: 'The opening',
                chapterIndex: 0, access: 'FULL', content: '<p><span data-type="mention" data-id="mira" data-label="Mira">Mira</span> crossed the bridge.</p>',
                previewWordCount: 8, fullWordCount: 8,
            } });
        }
        if (path === '/api/characters/book/' + book.id) {
            expect(url.searchParams.get('chapterId')).toBe('opening');
            characterReads++;
            if (!allowCharacters) return route.fulfill({ status: 503, json: { message: 'Characters are unavailable.' } });
            return route.fulfill({ json: [{ id: 'mira', name: 'Mira', bookId: book.id, description: 'The bridge keeper.' }] });
        }
        return route.fulfill({ json: [] });
    });
    await page.goto('/book/' + book.id + '/chapter/opening');
    await expect(page.locator('.reader-copy')).toContainText('crossed the bridge.');
    const retry = page.getByRole('button', { name: 'Retry character details for Mira' });
    await expect(retry).toBeEnabled({ timeout: 2500 });
    const beforeStory = bookReads;
    const beforeChapter = chapterReads;
    const beforeRetry = characterReads;
    allowCharacters = true;
    await retry.click();
    await page.getByRole('button', { name: 'View Mira' }).click();
    await expect(page.getByRole('dialog', { name: 'Mira' })).toContainText('The bridge keeper.');
    expect(bookReads).toBe(beforeStory);
    expect(chapterReads).toBe(beforeChapter);
    expect(characterReads).toBe(beforeRetry + 1);
});
