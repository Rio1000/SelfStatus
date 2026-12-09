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
  if (nudge.type === 'safe') return { title: `${name} got home safe 🏠`, body: `Just letting you know${where}`.slice(0, 240) };
  return { title: `${name} is thinking of you ♥`, body: `A little tap, just because${where}`.slice(0, 240) };
}

/* ---------------- time zones ---------------- */

/** Local calendar parts of `now` in an IANA time zone. */
function localParts(now, tz) {
  let f;
  try {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  } catch {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  }
  const p = Object.fromEntries(f.formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const dow = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  const minutes = Number(p.hour) * 60 + Number(p.minute);
  return { day: `${p.year}-${p.month}-${p.day}`, dow, minutes, hm: `${p.hour}:${p.minute}` };
}

const toMinutes = (hm) => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + m; };

/** Epoch ms of a wall-clock time (YYYY-MM-DD + HH:MM) in a time zone. */
function epochAt(day, hm, tz) {
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi] = hm.split(':').map(Number);
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = localParts(guess, tz);
    const [py, pm, pd] = p.day.split('-').map(Number);
    const seen = Date.UTC(py, pm - 1, pd, Math.floor(p.minutes / 60), p.minutes % 60);
    guess += wanted - seen;
  }
  return guess;
}

/** Is `now` inside the person's quiet hours (which may run past midnight)? */
function inQuietHours(user, now = Date.now()) {
  const q = user && user.quiet;
  if (!q || !q.on || !q.from || !q.to) return false;
  const m = localParts(now, user.tz).minutes;
  const from = toMinutes(q.from);
  const to = toMinutes(q.to);
  if (from === to) return false;
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/**
 * Should this person be pushed about something of `kind`, now?
 * kind: a status kind, or 'nudge', 'safe', 'reaction', 'got', 'reminder'.
 */
function shouldNotify(user, kind, now = Date.now()) {
  if (!user) return true;
  if (!wants(user.notify, kind === 'got' ? 'need' : kind)) return false;
  if (inQuietHours(user, now)) return kind === 'need' && user.quiet.needs !== false;
  return true;
}

/* ---------------- routines & reminders (scheduled every 15 minutes) ---------------- */

const TICK_MS = 15 * 60e3;

/**
 * If a routine should start now (within the last tick window), the day it is
 * for and when it ends; otherwise null.
 */
function routineDue(r, now = Date.now()) {
  if (!r || !Array.isArray(r.days) || !r.start || !r.end) return null;
  const p = localParts(now, r.tz);
  if (!r.days.includes(p.dow)) return null;
  const start = toMinutes(r.start);
  const since = p.minutes - start;
  if (since < 0 || since * 60e3 >= TICK_MS + 5 * 60e3) return null;
  if (r.lastRun === p.day) return null;
  let until = epochAt(p.day, r.end, r.tz);
  if (toMinutes(r.end) <= start) until += 864e5; // ends after midnight
  if (until <= now + 60e3) return null;
  return { day: p.day, until };
}

/** The evening reminder goes out in the tick that covers 20:00 local time. */
function reminderDue(user, now = Date.now()) {
  if (!user || user.reminders === false || !user.tz) return null;
  const p = localParts(now, user.tz);
  const since = p.minutes - 20 * 60;
  return since >= 0 && since * 60e3 < TICK_MS ? p.day : null;
}

/* ---------------- reactions ---------------- */

/** Push text for a reaction, or null when nothing new worth a push happened. */
function reactionNotification(before, after, status, group) {
  if (!after) return null;
  const name = (after.name || 'Someone').slice(0, 32);
  const where = group && group.kind !== 'direct' && group.name ? ` · ${group.name}` : '';
  const what = status && status.headline ? `“${status.headline}”` : 'your status';
  if (after.got && !(before && before.got)) {
    const needs = status && Array.isArray(status.needs) && status.needs.length ? status.needs.join(', ') : '';
    return { kind: 'got', title: `${name} has got it 🙋`, body: (needs ? `Your need: ${needs}` : `For ${what}`) + where };
  }
  if (after.emoji && (!before || before.emoji !== after.emoji)) {
    return { kind: 'reaction', title: `${name} ${after.emoji} ${what}`, body: `A reaction to your status${where}` };
  }
  return null;
}

/* ---------------- widget ---------------- */

const KIND_SHORT = { mind: 'Mind', body: 'Body', focus: 'Focus', detox: 'Offline', need: 'Needs' };

/**
 * What the iPhone widget shows: everyone in your circles (deduplicated), Needs
 * first, then live statuses by how soon they end, then people with none.
 */
function buildWidgetPayload({ uid, groups, statuses, nudges }, now = Date.now()) {
  const people = new Map();
  for (const g of groups) {
    const byUser = statuses[g.id] || {};
    for (const m of g.members || []) {
      const s = byUser[m];
      const live = !!(s && toMillis(s.until) > now);
      const prev = people.get(m);
      if (prev && (prev.live || !live)) continue;
      people.set(m, {
        name: (s && s.name) || (g.memberNames && g.memberNames[m]) || 'Someone',
        self: m === uid,
        live,
        kind: live ? s.kind : null,
        label: live ? (KIND_SHORT[s.kind] || 'Status') : null,
        color: live && /^#[0-9a-f]{6}$/i.test(s.color || '') ? s.color : null,
        headline: live ? (s.headline || '').slice(0, 60) : '',
        needs: live && Array.isArray(s.needs) ? s.needs.slice(0, 4) : [],
        until: live ? toMillis(s.until) : null,
      });
    }
  }
  const rank = (p) => (p.live && p.kind === 'need' && !p.self ? 0 : p.live && !p.self ? 1 : p.self ? 2 : 3);
  const list = [...people.values()].sort((a, b) => rank(a) - rank(b) || (a.until || 0) - (b.until || 0) || a.name.localeCompare(b.name));
  const hearts = [];
  for (const n of nudges || []) {
    if (n.from === uid || (n.to !== 'all' && n.to !== uid)) continue;
    const at = toMillis(n.at);
    if (now - at > 864e5) continue;
    hearts.push({ name: (n.fromName || 'Someone').slice(0, 32), type: n.type === 'safe' ? 'safe' : 'heart', at });
  }
  hearts.sort((a, b) => b.at - a.at);
  return {
    updated: now,
    needs: list.filter((p) => p.live && p.kind === 'need' && !p.self).length,
    people: list.slice(0, 12),
    hearts: hearts.slice(0, 3),
  };
}

/** FCM error codes that mean the token is dead and should be deleted. */
const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

module.exports = {
  toMillis, fmtSpan, isFreshPost, wants, buildNotification, nudgeRecipients, buildNudgeNotification,
  localParts, epochAt, inQuietHours, shouldNotify, routineDue, reminderDue, reactionNotification,
  buildWidgetPayload, DEAD_TOKEN_CODES,
};
