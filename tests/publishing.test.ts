import test from 'node:test';
import assert from 'node:assert/strict';

import { toUtcSchedule, publicationStatusLabel } from '../utils/publishing.ts';

test('toUtcSchedule rejects an invalid local value', () => {
    assert.throws(() => toUtcSchedule('not-a-date'), /valid release time/i);
});

test('toUtcSchedule rejects a release less than two minutes away', () => {
    const now = new Date('2026-09-01T12:00:00Z');
    assert.throws(() => toUtcSchedule('2026-09-01T12:01', now), /two minutes/i);
});

test('toUtcSchedule emits an ISO UTC instant', () => {
    const result = toUtcSchedule('2026-09-01T18:00', new Date('2026-08-29T12:00:00Z'));
    assert.match(result, /^2026-09-01T\d{2}:\d{2}:00\.000Z$/);
});

test('chapter editor keeps autosave and publishing states separate', async () => {
    const { readFile } = await import('node:fs/promises');
    const editor = await readFile(new URL('../pages/ChapterEditorPage.tsx', import.meta.url), 'utf8');

    assert.match(editor, /publishState/);
    assert.match(editor, /Publish updates/);
    assert.doesNotMatch(editor, /saveState === 'saving' \? 'Publishing/);
});

test('saving a draft revision does not silently unpublish an already public chapter', async () => {
    const { readFile } = await import('node:fs/promises');
    const controller = await readFile(new URL('../backend/src/main/java/com/wordweft/book/controller/BookController.java', import.meta.url), 'utf8');

    assert.match(controller, /"draft"\.equals\(status\) && !"published"\.equals\(chapter\.getStatus\(\)\)/);
});


test('one publication label includes the scheduled date timezone and relative timing', () => {
    const label = publicationStatusLabel({ status: 'scheduled', scheduledAt: '2026-10-03T15:00:00Z' }, new Date('2026-10-03T14:00:00Z'));
    assert.match(label, /^Scheduled ·/);
    assert.match(label, /in 1 hour/);
    assert.doesNotMatch(label, /Private draft/);
    assert.equal(publicationStatusLabel({ status: 'draft' }), 'Private draft');
    assert.match(publicationStatusLabel({ status: 'published', publishedAt: '2026-10-03T15:00:00Z' }), /^Published ·/);
});

test('release scheduling does not silently move a skipped or repeated local time', () => {
    const originalTimezone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
        assert.throws(() => toUtcSchedule('2027-03-14T02:30', new Date('2027-03-01T12:00:00Z')), /does not exist/i);
        assert.throws(() => toUtcSchedule('2027-11-07T01:30', new Date('2027-11-01T12:00:00Z')), /occurs twice/i);
        assert.equal(toUtcSchedule('2027-03-14T03:30', new Date('2027-03-01T12:00:00Z')), '2027-03-14T07:30:00.000Z');
        assert.equal(toUtcSchedule('2027-11-07T02:30', new Date('2027-11-01T12:00:00Z')), '2027-11-07T07:30:00.000Z');
    } finally {
        if (originalTimezone === undefined) delete process.env.TZ;
        else process.env.TZ = originalTimezone;
    }
});
