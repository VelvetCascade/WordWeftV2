import { expect, test } from '@playwright/test';

for (const [title, becomesDraftElsewhere] of [
  ['unpublishing the last public chapter asks before changing visibility', false],
  ['unpublish stays directional when another tab already moved the chapter to draft', true],
] as const) {
  test(title, async ({ page }) => {
    const bookId = 'unpublish-confirmation-story';
    const chapterId = 'last-public-chapter';
    const writer = { id: 'confirm-writer', name: 'Fixture Writer', avatarUrl: '', bio: '' };
    let status = 'published';
    let changes = 0;
    const chapter = () => ({ id: chapterId, title: 'The only public chapter', status, wordCount: 180,
      viewCount: 0, likesCount: 0, commentCount: 0, contentWarnings: [] });
    const user = () => ({ id: writer.id, username: writer.name, avatarUrl: '', library: [], following: [],
      hasSeenWritingDemo: true, writtenBooks: [{ id: bookId, title: 'A visibility fixture', author: writer,
        coverUrl: '', genres: [], tags: [], publicationStatus: 'published', ageRating: 'ALL_AGES', chapters: [chapter()] }],
    });
    await page.addInitScript(() => {
      localStorage.setItem('wordweft_jwt', 'unpublish-confirmation-fixture');
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/users/me') return route.fulfill({ json: user() });
      if (path === `/api/books/${bookId}/chapters/${chapterId}/unpublish`) {
        expect(route.request().method()).toBe('POST');
        changes++;
        status = 'draft';
        return route.fulfill({ json: user() });
      }
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });

    await page.goto(`/write/book/${bookId}/manage`);
    const actions = page.locator('summary[aria-label="Actions for The only public chapter"]');
    const unpublish = page.getByRole('button', { name: 'Unpublish', exact: true });
    const confirmation = page.getByRole('alertdialog', { name: 'Unpublish this chapter?' });
    await actions.click();
    await unpublish.click();
    await expect(confirmation).toContainText('no published chapters readers can open');
    expect(changes).toBe(0);
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(confirmation).toBeHidden();
    expect(changes).toBe(0);

    await actions.click();
    await unpublish.click();
    if (becomesDraftElsewhere) status = 'draft';
    await confirmation.getByRole('button', { name: 'Unpublish chapter', exact: true }).click();
    await expect.poll(() => changes).toBe(1);
    await expect(page.locator('.ww-manage-chapter-card')).toContainText('draft');
  });
}

test('a changed chapter release requires a new unpublish confirmation', async ({ page }) => {
  const bookId = 'unpublish-impact-story';
  const chapter = (id: string, title: string) => ({ id, title, status: 'published',
    wordCount: 120, viewCount: 0, likesCount: 0, commentCount: 0 });
  const first = chapter('first', 'Opening');
  const second = chapter('second', 'New release');
  const writer = { id: 'impact-writer', name: 'Fixture Writer' };
  let secondPublished = false;
  let attempts = 0;
  const user = () => ({ id: writer.id, username: writer.name, library: [], following: [],
    hasSeenWritingDemo: true, writtenBooks: [{ id: bookId, title: 'A changing story', author: writer,
      genres: [], tags: [], publicationStatus: 'published', chapters: secondPublished ? [first, second] : [first] }] });
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'unpublish-impact-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: user() });
    if (path === '/api/books/' + bookId + '/chapters/first/unpublish') {
      attempts++;
      expect(route.request().postDataJSON()).toEqual({
        chapters: [{ id: 'first', status: 'published', scheduledAt: null }],
        leavesNoPublishedChapters: true,
      });
      return route.fulfill({ status: 409, json: { message: 'Chapter visibility changed.' } });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  await page.goto('/write/book/' + bookId + '/manage');
  const actions = page.getByLabel('Actions for Opening');
  const opening = page.locator('.ww-manage-chapter-card').filter({ hasText: 'Opening' });
  await actions.click();
  await opening.getByRole('button', { name: 'Unpublish', exact: true }).click();
  const confirmation = page.getByRole('alertdialog');
  await expect(confirmation).toHaveAccessibleName('Unpublish this chapter?');
  secondPublished = true;
  await confirmation.getByRole('button', { name: 'Unpublish chapter', exact: true }).click();
  await expect(page.getByText('Chapter visibility changed. Review the updated list before unpublishing.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'New release' })).toBeVisible();
  await actions.click();
  await opening.getByRole('button', { name: 'Unpublish', exact: true }).click();
  await expect(confirmation).toHaveAccessibleName('Unpublish this chapter and later chapters?');
  await expect(confirmation).toContainText('1 later published or scheduled chapter');
  expect(attempts).toBe(1);
});
