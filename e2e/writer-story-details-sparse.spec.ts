import { expect, test } from '@playwright/test';

test('a title edit sends only the title and keeps newer story details from another tab', async ({ page }) => {
    const writer = { id: 'sparse-details-writer', name: 'Fixture Writer', avatarUrl: '' };
    const book = { id: 'sparse-story-details', title: 'The previous title', summary: 'The old introduction.',
        description: 'A longer existing description.', coverUrl: '', tags: ['Friendship'], genres: ['Fantasy'],
        author: writer, chapters: [], readingStatus: 'Ongoing', publicationStatus: 'draft', ageRating: 'TEEN_13' };
    const viewer = { id: writer.id, username: writer.name, avatarUrl: '', library: [], writtenBooks: [book],
        following: [], hasSeenWritingDemo: true };
    let body: Record<string, unknown> | undefined;
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'sparse-story-details-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
        if (url.pathname === '/api/users/me') return route.fulfill({ json: viewer });
        if (url.pathname === '/api/books/' + book.id && route.request().method() === 'PATCH') {
            body = route.request().postDataJSON();
            return route.fulfill({ json: { ...viewer, writtenBooks: [{ ...book, summary: 'A newer introduction.', ...body }] } });
        }
        if (url.pathname === '/api/books/' + book.id) return route.fulfill({ json: book });
        if (url.pathname === '/api/books/genres') return route.fulfill({ json: ['Fantasy'] });
        if (url.pathname === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (url.pathname === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (url.pathname === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/write/book/' + book.id + '/manage');
    const open = page.getByRole('button', { name: 'Story details', exact: true });
    const details = page.getByRole('dialog', { name: 'Story details' });
    await open.click();
    await details.getByRole('textbox', { name: 'Title', exact: true }).fill('The revised title');
    await details.getByRole('button', { name: 'Save Changes', exact: true }).click();
    await expect.poll(() => body).toEqual({ title: 'The revised title' });
    await expect(details).toHaveCount(0);
    await open.click();
    await expect(details.getByRole('textbox', { name: /Short introduction/ })).toHaveValue('A newer introduction.');
});
