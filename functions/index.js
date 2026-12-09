// Cloud Functions: push new statuses and "thinking of you" taps to the other
// people in a circle, on every device where they turned notifications on.
// Needs the Blaze plan to deploy (`firebase deploy --only functions`).

const { onDocumentWritten, onDocumentCreated } = require('firebase-functions/v2/firestore');
const { setGlobalOptions } = require('firebase-functions/v2');
const { defineString } = require('firebase-functions/params');
const { logger } = require('firebase-functions');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const {
  isFreshPost, wants, buildNotification, nudgeRecipients, buildNudgeNotification, DEAD_TOKEN_CODES,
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

/** Push tokens of the given people whose notification preference accepts `kind`. */
async function tokensFor(recipients, kind) {
  const tokenRefs = [];
  await Promise.all(recipients.map(async (rid) => {
    const user = (await db.doc(`users/${rid}`).get()).data() || {};
    if (!wants(user.notify, kind)) return;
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

  const recipients = nudgeRecipients(nudge, group);
  const tokenRefs = await tokensFor(recipients, 'nudge');
  logger.info('nudge notification', { groupId, from: nudge.from, recipients: recipients.length, tokens: tokenRefs.length });
  if (!tokenRefs.length) return;

  const { title, body } = buildNudgeNotification(nudge, group);
  const link = `${appUrl()}?circle=${encodeURIComponent(groupId)}`;
  await send(tokenRefs, { title, body, tag: `nudge-${nudge.from}`, link, data: { groupId, author: nudge.from, kind: 'nudge' } });
});
