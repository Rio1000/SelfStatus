const test = require('node:test');
const assert = require('node:assert');
const { isFreshPost, wants, buildNotification, fmtSpan } = require('../notify');

const now = 1_800_000_000_000;
const base = { name: 'Maya', kind: 'focus', headline: 'Grant report', setAt: now - 1000, until: now + 2 * 3600e3 };

test('fresh post detection', () => {
  assert.equal(isFreshPost(undefined, base, now), true, 'new status');
  assert.equal(isFreshPost(base, undefined, now), false, 'cleared');
  assert.equal(isFreshPost(base, { ...base, name: 'May' }, now), false, 'rename only');
  assert.equal(isFreshPost(base, { ...base, setAt: now }, now), true, 're-posted');
  assert.equal(isFreshPost(undefined, { ...base, until: now - 1 }, now), false, 'expired');
  assert.equal(isFreshPost(undefined, { ...base, setAt: { toMillis: () => 5 }, until: { toMillis: () => now + 1e6 } }, now), true, 'Timestamp objects');
});

test('preferences', () => {
  assert.equal(wants(undefined, 'focus'), true);
  assert.equal(wants('all', 'mind'), true);
  assert.equal(wants('needs', 'focus'), false);
  assert.equal(wants('needs', 'need'), true);
  assert.equal(wants('off', 'need'), false);
});

test('notification text', () => {
  assert.deepEqual(buildNotification(base, { kind: 'group', name: 'Flatmates' }, now),
    { title: 'Maya · Focus', body: 'Grant report — for 2h · Flatmates' });
  assert.deepEqual(buildNotification({ ...base, kind: 'detox', name: 'Jonah', headline: 'Cabin weekend' }, { kind: 'direct' }, now),
    { title: 'Jonah is offline', body: 'Back in 2h — Cabin weekend' });
  assert.deepEqual(buildNotification({ ...base, kind: 'need', name: 'Ines', needs: ['Company', 'Food'], headline: '' }, { kind: 'direct' }, now),
    { title: 'Ines could use: Company, Food', body: 'for 2h' });
  assert.equal(buildNotification({ ...base, kind: 'need', needs: [] }, null, now).title, 'Maya needs something');
});

test('span formatting', () => {
  assert.equal(fmtSpan(30 * 60e3), '30 min');
  assert.equal(fmtSpan(90 * 60e3), '1h 30m');
  assert.equal(fmtSpan(72 * 3600e3), '3 days');
});

test('nudge recipients: one person, or everyone else', () => {
  const { nudgeRecipients } = require('../notify');
  const g = { members: ['a', 'b', 'c'] };
  assert.deepEqual(nudgeRecipients({ from: 'a', to: 'all' }, g), ['b', 'c']);
  assert.deepEqual(nudgeRecipients({ from: 'a', to: 'c' }, g), ['c']);
  assert.deepEqual(nudgeRecipients({ from: 'a', to: 'z' }, g), []);
  assert.deepEqual(nudgeRecipients({ from: 'a', to: 'a' }, g), []);
});

test('nudge notification text', () => {
  const { buildNudgeNotification } = require('../notify');
  assert.equal(buildNudgeNotification({ fromName: 'Ana' }, { kind: 'direct', name: 'x' }).body, 'A little tap, just because');
  assert.match(buildNudgeNotification({ fromName: 'Ana' }, { kind: 'group', name: 'Home' }).body, /· Home$/);
  assert.equal(buildNudgeNotification({ fromName: 'Ana' }, {}).title, 'Ana is thinking of you ♥');
});
