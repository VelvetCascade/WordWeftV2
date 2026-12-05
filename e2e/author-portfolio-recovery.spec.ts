import { expect, test } from '@playwright/test';

test('an unavailable story portfolio does not hide the author’s profile or public shelves', async ({ page }) => {
    const author = { id: 'author-recovery', username: 'The Lantern Writer', avatarUrl: '', bio: 'Stories from the mountains.',
        publicShelves: [{ id: 'shelf-one', name: 'Weekend reading', books: [] }] };
    const book = { id: 'lantern-story', title: 'Under the last lantern', coverUrl: '',
        author: { id: author.id, name: author.username, avatarUrl: '' }, genres: [], tags: [],
        readingStatus: 'Ongoing', publicationStatus: 'published', ageRating: 'ALL_AGES',
        chapters: [{ id: 'released', status: 'published', title: 'The opening' }] };
    let healthy = false;
    let profileRequests = 0;
    let booksRequests = 0;
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === `/api/users/${author.id}/profile`) { profileRequests++; return route.fulfill({ json: author }); }
        if (path === `/api/books/author/${author.id}`) {
            booksRequests++;
            if (!healthy) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
            return route.fulfill({ json: [book] });
        }
        return route.fulfill({ json: [] });
    });
    await page.goto('/author/' + author.id);
    await expect(page.getByRole('heading', { name: author.username, exact: true })).toBeVisible({ timeout: 2500 });
    await expect(page.getByRole('region', { name: 'Public shelves' }).getByText(/Weekend reading/)).toBeVisible();
    const error = page.getByRole('alert').filter({ hasText: 'Published stories could not be loaded.' });
    await expect(error).toBeVisible();
    await expect(page.getByText('No published works yet')).toHaveCount(0);

    const previousProfiles = profileRequests;
    const previousBookRequests = booksRequests;
    healthy = true;
    await error.getByRole('button', { name: 'Retry published stories' }).click();
    await expect(page.getByRole('heading', { name: book.title })).toBeVisible();
    await expect(error).toHaveCount(0);
    expect(booksRequests).toBeGreaterThan(previousBookRequests);
    expect(profileRequests).toBe(previousProfiles);
});
