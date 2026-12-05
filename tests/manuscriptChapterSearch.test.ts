import test from 'node:test';
import assert from 'node:assert/strict';
import { manuscriptChapterMatcher } from '../utils/manuscriptChapterSearch.ts';

test('chapter search folds Latin accents without changing exact chapter numbers', () => {
    assert.equal(manuscriptChapterMatcher('au-dela')('Au-delà du col', 12), true);
    assert.equal(manuscriptChapterMatcher('  ChapTer 12  ')('Au-delà du col', 12), true);
    assert.equal(manuscriptChapterMatcher('Chapter 1')('Chapter 12', 12), false);
    assert.equal(manuscriptChapterMatcher('कल')('क़ल की कहानी', 9), false);
});
