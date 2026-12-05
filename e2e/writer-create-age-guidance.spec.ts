import { expect, test } from '@playwright/test';

test('an ineligible mature rating is explained without sending or erasing the draft', async ({ page }) => {
    const viewer = { id: 'rating-fixture-writer', username: 'Fixture Young Writer', avatarUrl: '', library: [], writtenBooks: [],
        following: [], hasSeenWritingDemo: true, dateOfBirth: `${new Date().getFullYear() - 17}-01-01` };
    const draft = { id: 'age-guidance-draft', title: 'The unfinished lighthouse', publicationStatus: 'draft',
        ageRating: 'TEEN_13', readingStatus: 'Ongoing', coverUrl: '', chapters: [], genres: [], tags: [],
        author: { id: viewer.id, name: viewer.username, avatarUrl: '' } };
    const requests: { ageRating: string; title: string }[] = [];
    await page.addInitScript(() => {
        localStorage.setItem('wordweft_jwt', 'age-guidance-fixture');
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
        if (path === '/api/users/me') return route.fulfill({ json: viewer });
        if (path === '/api/books' && route.request().method() === 'POST') {
            const submitted = route.request().postDataJSON();
            requests.push({ ageRating: submitted.ageRating, title: submitted.title });
            if (submitted.ageRating === 'MATURE_18') return route.fulfill({ status: 403, json: { message: 'Posting rating not allowed.' } });
            return route.fulfill({ json: { ...viewer, createdBookId: draft.id, writtenBooks: [draft] } });
        }
        if (path === '/api/books/' + draft.id) return route.fulfill({ json: draft });
        if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
        if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
        if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
        return route.fulfill({ json: [] });
    });

    await page.goto('/write/book/create');
    const title = page.getByLabel('Story title');
    const rating = page.getByLabel('Age rating');
    await title.fill(draft.title);
    await rating.selectOption('MATURE_18');
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'You must be at least 18' })).toBeVisible({ timeout: 2500 });
    expect(requests).toEqual([]);
    await expect(title).toHaveValue(draft.title);
    await rating.selectOption('TEEN_13');
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await expect(page).toHaveURL('/write/book/' + draft.id + '/manage');
    expect(requests).toEqual([{ ageRating: 'TEEN_13', title: draft.title }]);
});
