import { expect, test } from '@playwright/test';

for (const manuallyPickTab of [false, true]) {
  test(`library progress retry ${manuallyPickTab ? 'respects an explicit tab' : 'picks the right initial tab'}`, async ({ page }) => {
    const book = { id: 'saved-fixture', title: 'A saved story', coverUrl: '', summary: 'Saved for later.',
      author: { id: 'fixture-writer', name: 'Test Writer', avatarUrl: '' }, genres: [], readingStatus: 'Ongoing',
      ageRating: 'ALL_AGES', addedDate: '2026-12-01T08:00:00Z', chapters: [
        { id: 'first-chapter', title: 'The first chapter', status: 'published' },
      ],
    };
    let requests = 0;
    let failProgress = true;
    let release!: () => void;
    const responseGate = new Promise<void>(resolve => { release = resolve; });
    await page.addInitScript(() => {
      localStorage.setItem('wordweft_jwt', 'library-progress-fixture-token');
      localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
      localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    });
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
      if (path === '/api/users/me') return route.fulfill({ json: {
        id: 'fixture-reader', username: 'Test Reader', avatarUrl: '',
        library: [{ id: 'all', name: 'All books', books: [book] }],
        writtenBooks: [], following: [], hasSeenWritingDemo: true,
      } });
      if (path === '/api/reading/progress') {
        requests++;
        if (failProgress) return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
        if (manuallyPickTab) await responseGate;
        return route.fulfill({ json: {} });
      }
      if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
      if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
      return route.fulfill({ json: [] });
    });
    try {
      await page.goto('/library');
      const alert = page.getByRole('alert').filter({ hasText: 'Your reading progress could not be loaded.' });
      await expect(alert).toBeVisible();
      failProgress = false;
      await alert.getByRole('button', { name: 'Retry' }).click();
      const tabs = page.getByRole('navigation', { name: 'Reading status' });
      if (manuallyPickTab) await tabs.getByRole('button', { name: /^All stories/ }).click();
      release();
      await expect(page.getByRole('heading', { name: 'A saved story' })).toBeVisible();
      await expect(tabs.getByRole('button', { name: manuallyPickTab ? /^All stories/ : /^Saved/ })).toHaveAttribute('aria-pressed', 'true');
      expect(requests).toBeGreaterThan(1);
    } finally {
      release();
    }
  });
}

test('a saved story with no released chapters opens its details instead of doing nothing', async ({ page }) => {
  const book = { id: 'not-released-yet', title: 'Coming to the shelf', coverUrl: '', summary: 'A forthcoming story.',
    author: { id: 'fixture-writer', name: 'Test Writer' }, genres: [], tags: [], publicationStatus: 'published',
    readingStatus: 'Ongoing', ageRating: 'ALL_AGES', chapters: [], rating: 0, reviewsCount: 0,
    viewCount: 0, likesCount: 0, commentCount: 0 };
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'library-unreleased-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: 'fixture-reader', username: 'Test Reader', avatarUrl: '',
      library: [{ id: 'all', name: 'All books', books: [book] }], writtenBooks: [], following: [],
      hasSeenWritingDemo: true,
    } });
    if (path === '/api/reading/progress') return route.fulfill({ json: {} });
    if (path === '/api/books/' + book.id) return route.fulfill({ json: book });
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  await page.goto('/library');
  const card = page.locator('.ww-library-book-v2').filter({ hasText: book.title });
  await expect(card.getByRole('button', { name: /^Start reading/ })).toHaveCount(0);
  await card.getByRole('button', { name: 'Story details: ' + book.title }).last().click();
  await expect(page).toHaveURL('/book/' + book.id);
  await expect(page.getByRole('heading', { name: book.title, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chapters coming soon' })).toBeDisabled();
});

test('an unavailable progress service still lets the right reader resume a locally saved chapter', async ({ page }) => {
  const book = { id: 'offline-story', title: 'A lantern in the rain', coverUrl: '',
    author: { id: 'fixture-writer', name: 'Test Writer', avatarUrl: '' }, genres: [], readingStatus: 'Ongoing',
    ageRating: 'ALL_AGES', addedDate: '2026-12-01T08:00:00Z', chapters: [
      { id: 'first', title: 'The door', status: 'published' },
      { id: 'second', title: 'The lantern', status: 'published' },
      { id: 'third', title: 'The hill', status: 'published' },
    ],
  };
  const anotherBook = { ...book, id: 'other-reader-story', title: 'Another story' };
  await page.addInitScript(({ chapters }) => {
    localStorage.setItem('wordweft_jwt', 'library-offline-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
    const timestamp = Date.now();
    localStorage.setItem('ww_reading_pending_v1:fixture-reader:offline-story', JSON.stringify({
      chapters, snapshots: [
        { chapterId: 'first', chapterIndex: 0, progress: 100, scrollPosition: 2000, timestamp: timestamp - 1 },
        { chapterId: 'second', chapterIndex: 1, progress: 47, scrollPosition: 620, timestamp },
      ],
    }));
    localStorage.setItem('ww_reading_pending_v1:different-reader:other-reader-story', JSON.stringify({
      chapters, snapshots: [{ chapterId: 'third', chapterIndex: 2, progress: 80, scrollPosition: 900, timestamp }],
    }));
  }, { chapters: book.chapters });
  let syncAttempts = 0;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: 'fixture-reader', username: 'Test Reader', avatarUrl: '',
      library: [{ id: 'all', name: 'All books', books: [book, anotherBook] }],
      writtenBooks: [], following: [], hasSeenWritingDemo: true,
    } });
    if (path === '/api/reading/progress') {
      if (route.request().method() !== 'GET') syncAttempts++;
      return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  await page.goto('/library');
  const recovery = page.getByRole('alert').filter({ hasText: 'Your reading progress could not be loaded.' });
  await expect(recovery.getByRole('button', { name: 'Retry' })).toBeVisible();
  const resume = page.getByRole('region', { name: 'Continue reading' });
  await expect(resume.getByRole('heading', { name: book.title })).toBeVisible();
  await expect(resume.getByRole('button', { name: 'Continue chapter 2' })).toBeVisible();
  await expect(resume.getByText(/47% through this chapter.*sync pending/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Reading\s+1$/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Saved/ }).click();
  await expect(page.getByRole('heading', { name: anotherBook.title })).toBeVisible();
  expect(syncAttempts).toBe(0);
});

test('a shelf action error is not hidden by an unrelated reading progress outage', async ({ page }) => {
  const book = { id: 'shelf-error-story', title: 'The last shelf', coverUrl: '',
    author: { id: 'fixture-writer', name: 'Test Writer', avatarUrl: '' }, genres: [], readingStatus: 'Ongoing',
    ageRating: 'ALL_AGES', chapters: [{ id: 'first', title: 'The first chapter', status: 'published' }],
  };
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'library-shelf-error-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: 'fixture-reader', username: 'Test Reader', avatarUrl: '',
      library: [{ id: 'all', name: 'All books', books: [book] }],
      writtenBooks: [], following: [], hasSeenWritingDemo: true,
    } });
    if (path === '/api/reading/progress' ||
        (path === '/api/library/' + book.id && route.request().method() === 'DELETE')) {
      return route.fulfill({ status: 503, json: { message: 'Temporary failure' } });
    }
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  await page.goto('/library');
  const progressError = page.getByRole('alert').filter({ hasText: 'Your reading progress could not be loaded.' });
  await expect(progressError.getByRole('button', { name: 'Retry' })).toBeVisible();
  await page.getByRole('button', { name: /^All stories/ }).click();
  await page.getByRole('button', { name: 'Remove The last shelf from library' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Remove this book?' });
  await dialog.getByRole('button', { name: 'Remove book' }).click();
  const removalError = dialog.getByRole('alert').filter({ hasText: 'The book could not be removed.' });
  await expect(removalError).toBeVisible({ timeout: 2500 });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(removalError).toHaveCount(0);
  await expect(page.getByRole('heading', { name: book.title })).toBeVisible();
  await expect(progressError).toBeVisible();
});

test('a long story remains in Reading when its total rounds down to zero percent', async ({ page }) => {
  const book = { id: 'long-zero-total', title: 'The two hundred roads', coverUrl: '',
    author: { id: 'fixture-writer', name: 'Test Writer', avatarUrl: '' }, genres: [], readingStatus: 'Ongoing',
    ageRating: 'ALL_AGES', addedDate: '2026-12-01T08:00:00Z', chapters: Array.from({ length: 200 }, (_, index) => ({
      id: `road-${index + 1}`, title: `Road ${index + 1}`, status: 'published',
    })),
  };
  await page.addInitScript(() => {
    localStorage.setItem('wordweft_jwt', 'library-zero-total-fixture');
    localStorage.setItem('ww_welcomeJourneyCompleted', 'true');
    localStorage.setItem('hasSeenWhatsNewPopup_v1', 'true');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (/\.[cm]?[jt]sx?$/.test(path)) return route.continue();
    if (path === '/api/users/me') return route.fulfill({ json: {
      id: 'fixture-reader', username: 'Test Reader', avatarUrl: '',
      library: [{ id: 'all', name: 'All books', books: [book] }],
      writtenBooks: [], following: [], hasSeenWritingDemo: true,
    } });
    if (path === '/api/reading/progress') return route.fulfill({ json: {
      [book.id]: {
        overallProgress: 0, lastReadChapterId: 'road-7', lastReadChapterIndex: 6, lastReadScrollPosition: 780,
        lastReadTimestamp: '2026-12-02T08:00:00Z', chapters: { 'road-7': { progress: 25, scrollPosition: 780 } },
      },
    } });
    if (path === '/api/notifications/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path === '/api/notifications/unread-count') return route.fulfill({ json: 0 });
    if (path === '/api/notifications') return route.fulfill({ json: { notifications: [], hasNext: false } });
    return route.fulfill({ json: [] });
  });

  await page.goto('/library');
  const resume = page.getByRole('region', { name: 'Continue reading' });
  await expect(resume.getByRole('button', { name: 'Continue chapter 7' })).toBeVisible({ timeout: 2500 });
  await expect(resume.getByText('25% through this chapter', { exact: false })).toBeVisible();
  await expect(resume.getByText('<1%', { exact: true })).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Reading status' });
  await expect(tabs.getByRole('button', { name: /^Reading\s*1$/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(tabs.getByRole('button', { name: /^Saved\s*0$/ })).toBeVisible();
});
