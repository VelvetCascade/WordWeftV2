import { expect, test } from '@playwright/test';

test('a failed shelf creation keeps the draft and a reopened dialog starts without stale errors', async ({ page }) => {
  let createRequests = 0;
  let release!: () => void;
  const pendingResponse = new Promise<void>(resolve => { release = resolve; });
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'library-create-shelf-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: 'fixture-reader', username: 'Test Reader', avatarUrl: '',
      library: [ { id: 'all', name: 'All books', books: [] } ],
      writtenBooks: [], following: [], hasSeenWritingDemo: true,
    } });
    if (path === '/api/library/shelves' && route.request().method() === 'POST') {
      createRequests++;
      await pendingResponse;
      return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
    }
    if (path === '/api/reading/progress') return route.fulfill({ json: {} });
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  try {
    await page.goto('/library');
    const open = page.getByRole('button', { name: 'New shelf' });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Create a shelf' });
    const name = dialog.getByRole('textbox', { name: 'Shelf name' });
    await name.fill('Weekend reads');
    await dialog.getByRole('radio', { name: /Public/ }).check();
    await dialog.getByRole('button', { name: 'Create shelf', exact: true }).click();
    await expect.poll(() => createRequests).toBe(1);
    await expect(dialog.getByRole('button', { name: 'Close create shelf dialog' })).toBeDisabled({ timeout: 2000 });
    release();
    await expect(dialog.getByRole('alert')).toContainText('The shelf could not be created.');
    await expect(name).toHaveValue('Weekend reads');
    await expect(dialog.getByRole('radio', { name: /Public/ })).toBeChecked();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'The shelf could not be created.' })).toHaveCount(0);
    await open.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
  } finally {
    release();
  }
});
