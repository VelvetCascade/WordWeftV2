import assert from 'node:assert/strict';
import test from 'node:test';
import { findResumableChapter } from '../utils/writerDrafts.ts';

const published = { id: 'live', status: 'published' } as const;
const edited = { id: 'private-edits', status: 'published', hasUnpublishedChanges: true } as const;
const draft = { id: 'draft', status: 'draft' } as const;
const scheduled = { id: 'scheduled', status: 'scheduled' } as const;

test('a published chapter with private edits can be resumed without creating a new chapter', () => {
    assert.equal(findResumableChapter([published, edited, scheduled]), edited);
});

test('prefer a known editable chapter and otherwise fall back to the last resumable one', () => {
    const chapters = [published, edited, draft, scheduled];
    assert.equal(findResumableChapter(chapters, edited.id), edited);
    assert.equal(findResumableChapter(chapters, published.id), draft);
    assert.equal(findResumableChapter(chapters, 'missing'), draft);
    assert.equal(findResumableChapter([published, scheduled]), undefined);
    assert.equal(findResumableChapter([]), undefined);
    assert.deepEqual(chapters.map(item => item.id), ['live', 'private-edits', 'draft', 'scheduled']);
});

test('a deliberately resumed scheduled chapter stays editable without becoming the default', () => {
    assert.equal(findResumableChapter([published, draft, scheduled], scheduled.id), scheduled);
    assert.equal(findResumableChapter([published, draft, scheduled]), draft);
    assert.equal(findResumableChapter([published, scheduled], scheduled.id), scheduled);
});
