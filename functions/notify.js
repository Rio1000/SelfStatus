// Pure helpers for status notifications (no Firebase imports, so they're unit-testable).

const KIND_LABEL = { mind: 'Mind', body: 'Body', focus: 'Focus', detox: 'Detox', need: 'Need' };

const toMillis = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : Number(t) || 0);

function fmtSpan(ms) {
  const m = Math.max(1, Math.round(ms / 60e3));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.floor(h / 24)} days`;
}

/** Should this write produce a notification at all? */
function isFreshPost(before, after, now = Date.now()) {
  if (!after) return false;                                   // cleared
  if (toMillis(after.until) <= now) return false;             // already expired
  if (before && toMillis(before.setAt) === toMillis(after.setAt)) return false; // rename / housekeeping
  return true;
}

/** A recipient's preference: 'all' (default), 'needs' (only Need statuses), or 'off'. */
function wants(pref, kind) {
  if (pref === 'off') return false;
  if (pref === 'needs') return kind === 'need';
  return true;
}

/** Title and body for a status, written without clock times (we don't know the reader's time zone). */
function buildNotification(status, group, now = Date.now()) {
  const name = status.name || 'Someone';
  const left = fmtSpan(toMillis(status.until) - now);
  const where = group && group.kind !== 'direct' && group.name ? ` · ${group.name}` : '';
  const headline = (status.headline || '').trim();
  let title, body;

  if (status.kind === 'detox') {
    title = `${name} is offline`;
    body = [`Back in ${left}`, headline].filter(Boolean).join(' — ');
  } else if (status.kind === 'need') {
    const needs = Array.isArray(status.needs) && status.needs.length ? status.needs.join(', ') : '';
    title = needs ? `${name} could use: ${needs}` : `${name} needs something`;
    body = [headline, `for ${left}`].filter(Boolean).join(' — ');
  } else {
    title = `${name} · ${KIND_LABEL[status.kind] || 'Status'}`;
    body = [headline, `for ${left}`].filter(Boolean).join(' — ');
  }
  return { title: title.slice(0, 120), body: (body + where).slice(0, 240) };
}

/** Who a "thinking of you" tap goes to: one person, or everyone else in the circle. */
function nudgeRecipients(nudge, group) {
  const members = (group && group.members) || [];
  if (!nudge || !nudge.from) return [];
  if (nudge.to && nudge.to !== 'all') return members.includes(nudge.to) && nudge.to !== nudge.from ? [nudge.to] : [];
  return members.filter((m) => m !== nudge.from);
}

function buildNudgeNotification(nudge, group) {
  const name = (nudge.fromName || 'Someone').slice(0, 32);
  const where = group && group.kind !== 'direct' && group.name ? ` · ${group.name}` : '';
  return { title: `${name} is thinking of you ♥`, body: `A little tap, just because${where}`.slice(0, 240) };
}

/** FCM error codes that mean the token is dead and should be deleted. */
const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

module.exports = { toMillis, fmtSpan, isFreshPost, wants, buildNotification, nudgeRecipients, buildNudgeNotification, DEAD_TOKEN_CODES };
