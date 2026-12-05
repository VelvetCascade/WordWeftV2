import { expect, test, type Page } from '@playwright/test';

const suggestion = { id: 'autocomplete-river', title: 'The river tale', coverUrl: '', genres: [], rating: 0, score: 1 };
async function openHomeSearch(page: Page, resolveQuery: (text: string) => Promise<{ error?: boolean }>) {
    await page.addInitScript(() => {
        localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
        localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        if (/\.[cm]?[jt]sx?$/.test(url.pathname)) return route.continue();
        if (url.pathname === '/api/search/autocomplete') {
            const result = await resolveQuery(url.searchParams.get('q') ?? '');
            if (result.error) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
            return route.fulfill({ json: { books: [suggestion], authors: [] } });
        }
        if (url.pathname === '/api/books') return route.fulfill({ json: { content: [], hasMore: false, totalElements: 0 } });
        if (url.pathname === '/api/books/hero') return route.fulfill({ json: { stories: [], novels: [], poems: [] } });
        if (url.pathname === '/api/books/home-genres') return route.fulfill({ json: {} });
        if (url.pathname === '/api/search') return route.fulfill({ json: {} });
        return route.fulfill({ json: [] });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/home');
    const search = page.locator('.v2-home-search');
    return { search, input: search.getByRole('combobox', { name: 'Search books, writers, or genres' }) };
}

test('Home never offers an older query’s books for a new query that fails', async ({ page }) => {
    let release!: () => void;
    let requested = false;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const { search, input } = await openHomeSearch(page, async query => {
        if (query !== 'Forest') return {};
        requested = true;
        await pending;
        return { error: true };
    });
    try {
        await input.fill('River');
        const old = search.getByText(suggestion.title, { exact: true });
        await expect(old).toBeVisible();
        await input.fill('Forest');
        await expect.poll(() => requested).toBe(true);
        await expect(old).toHaveCount(0, { timeout: 2500 });
        release();
        await expect(search.getByRole('alert')).toContainText('Search could not be loaded.');
        await expect(old).toHaveCount(0);
        await input.press('ArrowDown');
        await input.press('Enter');
        await expect(page).toHaveURL('/search?q=Forest');
    } finally {
        release();
    }
});

test('clearing Home search cannot reopen suggestions from a late response', async ({ page }) => {
    let release!: () => void;
    let requested = false;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const { search, input } = await openHomeSearch(page, async () => {
        requested = true;
        await pending;
        return {};
    });
    try {
        await input.fill('River');
        await expect.poll(() => requested).toBe(true);
        await search.getByRole('button', { name: 'Clear search' }).click();
        await expect(input).toHaveValue('');
        const response = page.waitForResponse(result => result.url().includes('/api/search/autocomplete'));
        release();
        await response;
        await expect(input).toBeFocused({ timeout: 2500 });
        await expect(search.locator('.hero-search-dropdown')).toHaveCount(0);
    } finally {
        release();
    }
});

test('Home search supports keyboard selection and dismisses suggestions without losing the query', async ({ page }) => {
    const { search } = await openHomeSearch(page, async () => ({}));
    const input = search.getByRole('combobox', { name: 'Search books, writers, or genres' });
    await input.fill('River', { timeout: 2500 });
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    const option = search.getByRole('listbox').getByRole('option').filter({ hasText: suggestion.title });
    await expect(option).toBeVisible();
    await input.press('ArrowDown');
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await expect(input).toHaveAttribute('aria-activedescendant', (await option.getAttribute('id'))!);
    await input.press('Escape');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('River');
    await expect(input).toHaveAttribute('aria-expanded', 'false');
    await expect(search.getByRole('listbox')).toHaveCount(0);
    await input.press('ArrowDown');
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('link', { name: 'Find a story by its opening' }).focus();
    await expect(input).toHaveAttribute('aria-expanded', 'false');
});
