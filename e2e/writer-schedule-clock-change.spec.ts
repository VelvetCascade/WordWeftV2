import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'America/New_York' });

for (const failsAfterSaving of [false, true]) {
  test(failsAfterSaving ? 'a failed release keeps the editor draft marked saved' : 'ambiguous local release times do not save or schedule a chapter', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-05T12:00:00Z'));
    const writer = { id: 'fixture-writer', name: 'Fixture Writer' };
    const bookId = 'schedule-clock-fixture';
    const chapter = { id: 'second', title: 'A scheduled chapter', content: '<p>A complete manuscript is ready.</p>',
      status: 'draft', wordCount: 6, editRevision: 2 };
    const book = { id: bookId, title: 'A time to publish', author: writer, genres: [], tags: [],
      chapters: [{ id: 'first', title: 'Opening', status: 'published' }, chapter], publicationStatus: 'published', ageRating: 'ALL_AGES' };
    const writes: string[] = [];
    const user = { id: writer.id, username: writer.name, library: [], writtenBooks: [book], following: [], hasSeenWritingDemo: true };
    await page.addInitScript(() => {
      localStorage.setItem('wordweft_jwt', 'schedule-clock-fixture');
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/users/me') return route.fulfill({ json: user });
      if (path.endsWith('/edit-session')) return route.fulfill({ json: chapter });
      if (path.startsWith('/api/books/' + bookId) && ['PATCH', 'PUT', 'POST'].includes(route.request().method())) {
        const method = route.request().method();
        writes.push(method);
        if (failsAfterSaving && method === 'PATCH') return route.fulfill({ json: user, headers: { 'X-Chapter-Revision': '3' } });
        if (failsAfterSaving && method === 'PUT') return route.fulfill({ status: 503, json: { message: 'Scheduling unavailable' } });
        return route.fulfill({ status: 400, json: { message: 'Unexpected write' } });
      }
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });
    await page.goto('/write/book/' + bookId + '/chapter/second/edit');
    await expect(page.locator('.rte-content')).toContainText('A complete manuscript');
    await page.getByRole('button', { name: 'Schedule chapter', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Schedule A scheduled chapter' });
    await expect(dialog).toContainText('America/New_York');
    await dialog.getByRole('checkbox', { name: /I approve this release/ }).check();
    const input = dialog.getByLabel('Release date and time');
    if (failsAfterSaving) {
      await input.fill('2027-03-14T04:30');
      await dialog.getByRole('button', { name: 'Schedule chapter', exact: true }).click();
      await expect(dialog.getByRole('alert')).toContainText('Your draft was saved, but the release was not confirmed.');
      expect(writes).toEqual(['PATCH', 'PUT']);
      await dialog.getByRole('button', { name: 'Keep editing' }).click();
      await expect(page.getByText('All changes saved', { exact: true }).first()).toBeAttached();
      return;
    }
    await input.fill('2027-03-14T02:30');
    await dialog.getByRole('button', { name: 'Schedule chapter', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('does not exist');
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toHaveAccessibleDescription(/does not exist/);
    await input.fill('2027-11-07T01:30');
    await expect(input).not.toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Schedule chapter', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('occurs twice');
    expect(writes).toEqual([]);
  });
}
