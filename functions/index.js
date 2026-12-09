// Cloud Functions (Blaze plan): push notifications for statuses, taps, "home
// safe" and reactions; a 15-minute tick for routines and the evening streak
// reminder; and the read-only JSON endpoint the iPhone widget polls.

const { onDocumentWritten, onDocumentCreated } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onRequest } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');
const { defineString } = require('firebase-functions/params');
const { logger } = require('firebase-functions');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const {
  isFreshPost, buildNotification, nudgeRecipients, buildNudgeNotification, shouldNotify,
  routineDue, reminderDue, reactionNotification, buildWidgetPayload, DEAD_TOKEN_CODES,
} = require('./notify');

// A circle of friends never needs more than a couple of instances; the cap also
// bounds the bill if something ever loops.
setGlobalOptions({ maxInstances: 2 });

initializeApp();
const db = getFirestore();

// Where notification clicks open the app: set in functions/.env (GitHub Pages),
// falling back to Firebase Hosting.
const APP_URL = defineString('APP_URL', { default: '' });
const appUrl = () => APP_URL.value() || `https://${process.env.GCLOUD_PROJECT}.web.app/`;

/**
 * Push tokens of the given people who want to hear about `kind` right now
 * (their notification preference, and quiet hours in their own time zone).
 */
async function tokensFor(recipients, kind, now = Date.now()) {
  const tokenRefs = [];
  await Promise.all(recipients.map(async (rid) => {
    const user = (await db.doc(`users/${rid}`).get()).data() || {};
    if (!shouldNotify(user, kind, now)) return;
    const tokens = await db.collection(`users/${rid}/tokens`).get();
    tokens.forEach((t) => tokenRefs.push({ token: t.id, ref: t.ref }));
  }));
  return tokenRefs;
}

/** Send one web push to many tokens, then delete tokens FCM says are dead. */
async function send(tokenRefs, { title, body, tag, link, data }) {
  const res = await getMessaging().sendEachForMulticast({
    tokens: tokenRefs.map((t) => t.token),
    webpush: {
      notification: {
        title,
        body,
        icon: `${appUrl()}icons/icon-192.png`,
        badge: `${appUrl()}icons/badge-96.png`,
        tag,
      },
      fcmOptions: { link },
    },
    data,
  });
  const dead = res.responses
    .map((r, i) => (!r.success && DEAD_TOKEN_CODES.has(r.error?.code) ? tokenRefs[i].ref : null))
    .filter(Boolean);
  await Promise.all(dead.map((ref) => ref.delete()));
  logger.info('sent', { success: res.successCount, failure: res.failureCount, removedTokens: dead.length });
}

exports.notifyOnStatus = onDocumentWritten('groups/{groupId}/statuses/{uid}', async (event) => {
  const { groupId, uid } = event.params;
  const before = event.data?.before?.data();
  const after = event.data?.after?.data();
  if (!isFreshPost(before, after)) return;

  const group = (await db.doc(`groups/${groupId}`).get()).data();
  if (!group) return;

  const recipients = (group.members || []).filter((m) => m !== uid);
  const tokenRefs = await tokensFor(recipients, after.kind);
  logger.info('status notification', { groupId, author: uid, kind: after.kind, recipients: recipients.length, tokens: tokenRefs.length });
  if (!tokenRefs.length) return;

  const { title, body } = buildNotification(after, group);
  const link = `${appUrl()}?circle=${encodeURIComponent(groupId)}`;
  // Same tag per author: a status shared to several circles shows once,
  // and a newer status replaces the older one.
  await send(tokenRefs, { title, body, tag: `status-${uid}`, link, data: { groupId, author: uid, kind: String(after.kind) } });
});

// "Thinking of you" taps. Treated like a gentle status: people on "Only needs"
// or "Nothing" don't get them pushed.
exports.notifyOnNudge = onDocumentCreated('groups/{groupId}/nudges/{nudgeId}', async (event) => {
  const { groupId } = event.params;
  const nudge = event.data?.data();
  if (!nudge) return;
  const group = (await db.doc(`groups/${groupId}`).get()).data();
  if (!group) return;

  const kind = nudge.type === 'safe' ? 'safe' : 'nudge';
  const recipients = nudgeRecipients(nudge, group);
  const tokenRefs = await tokensFor(recipients, kind);
  logger.info('nudge notification', { groupId, from: nudge.from, kind, recipients: recipients.length, tokens: tokenRefs.length });
  if (!tokenRefs.length) return;

  const { title, body } = buildNudgeNotification(nudge, group);
  const link = `${appUrl()}?circle=${encodeURIComponent(groupId)}`;
  // "Home safe" goes to every circle at once: one tag so it shows once.
  await send(tokenRefs, { title, body, tag: `${kind}-${nudge.from}`, link, data: { groupId, author: nudge.from, kind } });
});

// Reactions and "I've got it" on someone's status: pushed to that person only.
exports.notifyOnReaction = onDocumentWritten('groups/{groupId}/reactions/{reactionId}', async (event) => {
  const { groupId } = event.params;
  const before = event.data?.before?.data();
  const after = event.data?.after?.data();
  if (!after || after.author === after.reactor) return;

  const [groupSnap, statusSnap] = await Promise.all([
    db.doc(`groups/${groupId}`).get(),
    db.doc(`groups/${groupId}/statuses/${after.author}`).get(),
  ]);
  const group = groupSnap.data();
  const status = statusSnap.data();
  // Only for the status it was meant for, and only while it's still up.
  if (!group || !status || toMillisSafe(status.setAt) !== after.for) return;

  const note = reactionNotification(before, after, status, group);
  if (!note) return;
  const tokenRefs = await tokensFor([after.author], note.kind);
  logger.info('reaction notification', { groupId, kind: note.kind, tokens: tokenRefs.length });
  if (!tokenRefs.length) return;
  const link = `${appUrl()}?circle=${encodeURIComponent(groupId)}`;
  await send(tokenRefs, { title: note.title, body: note.body, tag: `${note.kind}-${after.reactor}`, link, data: { groupId, author: after.reactor, kind: note.kind } });
});

function toMillisSafe(t) {
  if (!t) return 0;
  if (typeof t === 'number') return t;
  if (typeof t.toMillis === 'function') return t.toMillis();
  return 0;
}

/* ---------------- every 15 minutes: routines and the evening reminder ---------------- */

async function runRoutines(now) {
  const snap = await db.collectionGroup('routines').get();
  let posted = 0;
  for (const r of snap.docs) {
    const routine = r.data();
    const due = routineDue(routine, now);
    if (!due) continue;
    const uid = r.ref.parent.parent.id;
    const user = (await db.doc(`users/${uid}`).get()).data() || {};
    const batch = db.batch();
    let any = false;
    for (const gid of routine.groups || []) {
      const group = (await db.doc(`groups/${gid}`).get()).data();
      if (!group || !(group.members || []).includes(uid)) continue;
      const ref = db.doc(`groups/${gid}/statuses/${uid}`);
      const current = (await ref.get()).data();
      // Never cover something the person posted by hand that's still up.
      if (current && toMillisSafe(current.until) > now && !current.routine) continue;
      batch.set(ref, {
        kind: routine.kind,
        color: routine.color,
        headline: routine.headline || '',
        note: '',
        needs: [],
        capacity: null,
        image: null,
        until: due.until,
        uid,
        name: user.name || 'Someone',
        setAt: FieldValue.serverTimestamp(),
        routine: true,
      });
      any = true;
    }
    if (any) {
      batch.set(db.doc(`users/${uid}/history/${due.day.slice(0, 7)}`), {
        [due.day]: FieldValue.arrayUnion({ c: routine.color, k: routine.kind, h: routine.headline || '', t: now }),
      }, { merge: true });
      posted++;
    }
    batch.update(r.ref, { lastRun: due.day });
    await batch.commit();
  }
  return posted;
}

async function runReminders(now) {
  // A "!=" query would skip people who never touched the setting (it defaults
  // to on), so read everyone; for a few friends that's a handful of reads.
  const users = await db.collection('users').get();
  let sent = 0;
  for (const u of users.docs) {
    const user = u.data();
    const day = reminderDue(user, now);
    if (!day || !shouldNotify(user, 'reminder', now)) continue;
    const groups = await db.collection('groups').where('members', 'array-contains', u.id).get();
    const shared = groups.docs.filter((g) => (g.data().members || []).length >= 2);
    if (!shared.length) continue;
    const days = await Promise.all(shared.map((g) => g.ref.collection('days').doc(day).get()));
    if (days.some((d) => d.exists && d.data()[u.id] === true)) continue;
    const tokens = await u.ref.collection('tokens').get();
    if (tokens.empty) continue;
    const tokenRefs = tokens.docs.map((t) => ({ token: t.id, ref: t.ref }));
    await send(tokenRefs, {
      title: 'A quick check-in? 🌙',
      body: 'Open Self/Status to keep your streak going tonight.',
      tag: 'reminder',
      link: appUrl(),
      data: { kind: 'reminder' },
    });
    sent++;
  }
  return sent;
}

exports.tick = onSchedule({ schedule: 'every 15 minutes', timeZone: 'UTC', retryCount: 0 }, async () => {
  const now = Date.now();
  const [routines, reminders] = await Promise.all([runRoutines(now), runReminders(now)]);
  logger.info('tick', { routines, reminders });
});

/* ---------------- the iPhone widget's JSON ---------------- */

exports.widget = onRequest({ cors: false, maxInstances: 2 }, async (req, res) => {
  res.set('Cache-Control', 'private, max-age=60');
  const key = String(req.query.key || '');
  if (req.method !== 'GET' || !/^[A-Za-z0-9_-]{24,64}$/.test(key)) {
    res.status(400).json({ error: 'bad request' });
    return;
  }
  const link = (await db.doc(`widgetKeys/${key}`).get()).data();
  if (!link || !link.uid) {
    res.status(404).json({ error: 'unknown key' });
    return;
  }
  const uid = link.uid;
  const now = Date.now();
  const groupsSnap = await db.collection('groups').where('members', 'array-contains', uid).get();
  const groups = groupsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const statuses = {};
  const nudges = [];
  const since = new Date(now - 864e5);
  await Promise.all(groups.map(async (g) => {
    const [st, nd] = await Promise.all([
      db.collection(`groups/${g.id}/statuses`).get(),
      db.collection(`groups/${g.id}/nudges`).where('at', '>=', since).get(),
    ]);
    statuses[g.id] = {};
    st.forEach((d) => { const v = d.data(); statuses[g.id][d.id] = { ...v, until: toMillisSafe(v.until) }; });
    nd.forEach((d) => { const v = d.data(); nudges.push({ ...v, at: toMillisSafe(v.at) }); });
  }));
  res.json(buildWidgetPayload({ uid, groups, statuses, nudges }, now));
});
