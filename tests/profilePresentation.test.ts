import test from 'node:test';
import assert from 'node:assert/strict';
import { authorRating, countLabel, normalizeProfileJoinDate, profileJoinMonth, profileOutboundLink } from '../utils/profilePresentation.ts';

test('unrated stories cannot reduce an author rating and reviews weight rated stories', () => {
  assert.deepEqual(authorRating([{rating: 5, reviewsCount: 2}, {rating: 3, reviewsCount: 1}, {rating: 0, reviewsCount: 0}]), {average: 13/3, reviews: 3});
  assert.deepEqual(authorRating([{rating: 0, reviewsCount: 0}]), {average: null, reviews: 0});
});
test('singular and plural labels remain explicit', () => {
  assert.equal(countLabel(1, 'follower'), '1 follower');
  assert.equal(countLabel(2, 'story', 'stories'), '2 stories');
});

test('profile membership is a validated calendar date in every time zone', () => {
    assert.equal(profileJoinMonth('2026-12-01'), 'December 2026');
    assert.equal(profileJoinMonth([2026, 12, 1]), 'December 2026');
    assert.equal(normalizeProfileJoinDate('2024-02-29T00:00:00Z'), '2024-02-29');
    assert.equal(normalizeProfileJoinDate([2026, 2, 29]), null);
    assert.equal(normalizeProfileJoinDate(['bad', 12, 1]), null);
    assert.equal(normalizeProfileJoinDate(undefined), null);
});

test('legacy profile links become absolute without misleading social destinations', () => {
    assert.equal(profileOutboundLink('x.com/fixture', 'twitter'), 'https://x.com/fixture');
    assert.equal(profileOutboundLink('HTTPS://portfolio.example.test/writing'), 'https://portfolio.example.test/writing');
    assert.equal(profileOutboundLink('https://portfolio.example.test/writing', 'instagram'), null);
    assert.equal(profileOutboundLink('mailto:legacy@example.test', 'threads'), null);
});
