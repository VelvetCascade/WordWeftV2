import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileDraftPatch, restoreProfileDraft, type ProfileDraft } from '../utils/profileSettingsDraft.ts';

const latest: ProfileDraft = {
    name: 'Reader', avatarUrl: 'latest-photo', avatarFileId: 'latest-file', bio: 'Latest bio', location: '',
    website: '', dateOfBirth: '', allowMatureContent: false, publicReadingStats: false,
    twitter: '', instagram: '', threads: '', selectedGenres: ['Mystery'],
};

test('restoring an older form preserves only edits and does not submit unchanged privacy choices', () => {
    const previous = { ...latest, publicReadingStats: true, selectedGenres: ['Romance'] };
    const restored = restoreProfileDraft(latest, JSON.stringify(previous), { ...previous, bio: 'Unsaved bio' });
    assert.equal(restored.publicReadingStats, false);
    assert.deepEqual(restored.selectedGenres, ['Mystery']);
    assert.equal(restored.bio, 'Unsaved bio');
    assert.deepEqual(profileDraftPatch(latest, restored), { bio: 'Unsaved bio' });
});

test('intentional preference edits persist and an avatar remains an atomic url and file pair', () => {
    const previous = { ...latest, avatarUrl: 'old-photo', avatarFileId: 'old-file' };
    const restored = restoreProfileDraft(latest, JSON.stringify(previous), { ...previous,
        publicReadingStats: true, avatarUrl: 'new-photo', avatarFileId: null, selectedGenres: ['Fantasy'] });
    assert.deepEqual(profileDraftPatch(latest, restored), {
        publicReadingStats: true, avatarUrl: 'new-photo', avatarFileId: null, favoriteGenres: ['Fantasy'],
    });
    assert.equal(restoreProfileDraft(latest, '{', { publicReadingStats: true }), latest);
});
