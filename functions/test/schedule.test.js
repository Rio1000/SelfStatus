const test = require('node:test');
const assert = require('node:assert/strict');
const {
  localParts, epochAt, inQuietHours, shouldNotify, routineDue, reminderDue,
  reactionNotification, buildWidgetPayload, buildNudgeNotification,
} = require('../notify');

const NY = 'America/New_York';
// 2026-12-09 is a Wednesday. 20:05 in New York (EST, UTC-5) = 01:05 UTC next day.
const at = (iso) => Date.parse(iso);

test('localParts reads wall-clock time in a time zone', () => {
  const p = localParts(at('2026-12-10T01:05:00Z'), NY);
  assert.equal(p.day, '2026-12-09');
  assert.equal(p.dow, 3);
  assert.equal(p.hm, '20:05');
  assert.equal(localParts(at('2026-12-10T05:00:00Z'), NY).hm, '00:00'); // midnight is 00, not 24
  assert.equal(localParts(at('2026-12-10T01:05:00Z'), 'Not/AZone').hm, '01:05'); // bad zone -> UTC
});

test('epochAt is the inverse, including across DST', () => {
  assert.equal(epochAt('2026-12-09', '20:05', NY), at('2026-12-10T01:05:00Z'));
  assert.equal(epochAt('2026-07-01', '09:00', NY), at('2026-07-01T13:00:00Z')); // EDT
});

test('quiet hours across midnight, and Needs getting through', () => {
  const user = { tz: NY, notify: 'all', quiet: { on: true, from: '22:00', to: '07:00', needs: true } };
  const late = at('2026-12-10T04:00:00Z'); // 23:00 NY
  const morning = at('2026-12-10T13:00:00Z'); // 08:00 NY
  assert.equal(inQuietHours(user, late), true);
  assert.equal(inQuietHours(user, morning), false);
  assert.equal(shouldNotify(user, 'focus', late), false);
  assert.equal(shouldNotify(user, 'need', late), true);
  assert.equal(shouldNotify(user, 'got', late), false); // only real Needs get through
  assert.equal(shouldNotify({ ...user, quiet: { ...user.quiet, needs: false } }, 'need', late), false);
  assert.equal(shouldNotify(user, 'focus', morning), true);
  assert.equal(shouldNotify({ ...user, quiet: { ...user.quiet, on: false } }, 'focus', late), true);
  assert.equal(shouldNotify({ notify: 'needs' }, 'got', morning), true); // "got it" counts as about a need
  assert.equal(shouldNotify({ notify: 'off' }, 'need', morning), false);
});

test('routineDue fires once inside the window and ends at the right time', () => {
  const r = { tz: NY, days: [1, 2, 3, 4, 5], start: '09:00', end: '12:00', lastRun: null };
  const nine05 = at('2026-12-09T14:05:00Z'); // Wed 09:05 NY
  const due = routineDue(r, nine05);
  assert.equal(due.day, '2026-12-09');
  assert.equal(due.until, at('2026-12-09T17:00:00Z'));
  assert.equal(routineDue({ ...r, lastRun: '2026-12-09' }, nine05), null); // already ran
  assert.equal(routineDue(r, at('2026-12-09T13:55:00Z')), null); // 08:55, not yet
  assert.equal(routineDue(r, at('2026-12-09T14:40:00Z')), null); // 09:40, too late for this tick
  assert.equal(routineDue(r, at('2026-12-12T14:05:00Z')), null); // Saturday
  const overnight = { ...r, days: [3], start: '22:00', end: '07:00' };
  assert.equal(routineDue(overnight, at('2026-12-10T03:02:00Z')).until, at('2026-12-10T12:00:00Z'));
});

test('reminderDue only in the 20:00 tick, and only with a time zone', () => {
  const u = { tz: NY };
  assert.equal(reminderDue(u, at('2026-12-10T01:05:00Z')), '2026-12-09');
  assert.equal(reminderDue(u, at('2026-12-10T01:20:00Z')), null);
  assert.equal(reminderDue({ ...u, reminders: false }, at('2026-12-10T01:05:00Z')), null);
  assert.equal(reminderDue({}, at('2026-12-10T01:05:00Z')), null);
});

test('reaction notifications', () => {
  const status = { headline: 'Rough day', needs: ['food'] };
  const group = { kind: 'group', name: 'Home' };
  const got = reactionNotification(null, { name: 'Parker', got: true, emoji: null }, status, group);
  assert.equal(got.kind, 'got');
  assert.match(got.title, /Parker has got it/);
  assert.match(got.body, /food · Home/);
  const heart = reactionNotification(null, { name: 'Parker', got: false, emoji: '♥' }, status, group);
  assert.equal(heart.kind, 'reaction');
  assert.equal(reactionNotification({ emoji: '♥' }, { emoji: '♥', got: false }, status, group), null);
  assert.equal(reactionNotification({ got: true }, { got: true }, status, group), null);
});

test('home safe wording', () => {
  assert.match(buildNudgeNotification({ fromName: 'Rio', type: 'safe' }, { kind: 'direct' }).title, /home safe/);
});

test('widget payload: dedupe, needs first, hearts for me only', () => {
  const now = at('2026-12-09T15:00:00Z');
  const later = now + 3600e3;
  const groups = [
    { id: 'g1', members: ['me', 'a', 'b'], memberNames: { me: 'Rio', a: 'Ann', b: 'Bo' } },
    { id: 'g2', members: ['me', 'a', 'c'], memberNames: { c: 'Cy' } },
  ];
  const statuses = {
    g1: { a: { name: 'Ann', kind: 'focus', color: '#334455', headline: 'Deep work', until: later + 1 },
      b: { name: 'Bo', kind: 'need', color: '#aa0000', headline: 'Call me', needs: ['talk'], until: later + 5 },
      me: { name: 'Rio', kind: 'mind', color: '#00aa00', until: later } },
    g2: { a: { name: 'Ann', kind: 'focus', color: '#334455', until: now - 1 } },
  };
  const nudges = [
    { from: 'a', fromName: 'Ann', to: 'me', at: now - 60e3 },
    { from: 'b', fromName: 'Bo', to: 'all', type: 'safe', at: now - 30e3 },
    { from: 'a', fromName: 'Ann', to: 'b', at: now - 10e3 },
    { from: 'c', fromName: 'Cy', to: 'me', at: now - 2 * 864e5 },
  ];
  const p = buildWidgetPayload({ uid: 'me', groups, statuses, nudges }, now);
  assert.deepEqual(p.people.map((x) => x.name), ['Bo', 'Ann', 'Rio', 'Cy']);
  assert.equal(p.needs, 1);
  assert.equal(p.people[1].live, true); // live status in g1 wins over expired one in g2
  assert.equal(p.people[2].self, true);
  assert.equal(p.people[3].live, false);
  assert.deepEqual(p.hearts.map((h) => [h.name, h.type]), [['Bo', 'safe'], ['Ann', 'heart']]);
});
