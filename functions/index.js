// Cloud Function: when someone posts a status to a circle, push it to the
// circle's other members on every device where they turned notifications on.
// Needs the Blaze plan to deploy (`firebase deploy --only functions`).

const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { defineString } = require('firebase-functions/params');
const { logger } = require('firebase-functions');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const { isFreshPost, wants, buildNotification, DEAD_TOKEN_CODES } = require('./notify');

initializeApp();
const db = getFirestore();

// Where notification clicks open the app: set in functions/.env (GitHub Pages),
// falling back to Firebase Hosting.
const APP_URL = defineString('APP_URL', { default: '' });
const appUrl = () => APP_URL.value() || `https://${process.env.GCLOUD_PROJECT}.web.app/`;

exports.notifyOnStatus = onDocumentWritten('groups/{groupId}/statuses/{uid}', async (event) => {
  const { groupId, uid } = event.params;
  const before = event.data?.before?.data();
  const after = event.data?.after?.data();
  if (!isFreshPost(before, after)) return;

  const groupSnap = await db.doc(`groups/${groupId}`).get();
  const group = groupSnap.data();
  if (!group) return;

  const recipients = (group.members || []).filter((m) => m !== uid);
  const tokenRefs = [];
  await Promise.all(recipients.map(async (rid) => {
    const user = (await db.doc(`users/${rid}`).get()).data() || {};
    if (!wants(user.notify, after.kind)) return;
    const tokens = await db.collection(`users/${rid}/tokens`).get();
    tokens.forEach((t) => tokenRefs.push({ token: t.id, ref: t.ref }));
  }));

  logger.info('status notification', { groupId, author: uid, kind: after.kind, recipients: recipients.length, tokens: tokenRefs.length });
  if (!tokenRefs.length) return;

  const { title, body } = buildNotification(after, group);
  const link = `${appUrl()}?circle=${encodeURIComponent(groupId)}`;

  const res = await getMessaging().sendEachForMulticast({
    tokens: tokenRefs.map((t) => t.token),
    webpush: {
      notification: {
        title,
        body,
        icon: `${appUrl()}icons/icon-192.png`,
        badge: `${appUrl()}icons/badge-96.png`,
        // Same tag per author: a status shared to several circles shows once,
        // and a newer status replaces the older one.
        tag: `status-${uid}`,
      },
      fcmOptions: { link },
    },
    data: { groupId, author: uid, kind: String(after.kind) },
  });

  const dead = res.responses
    .map((r, i) => (!r.success && DEAD_TOKEN_CODES.has(r.error?.code) ? tokenRefs[i].ref : null))
    .filter(Boolean);
  await Promise.all(dead.map((ref) => ref.delete()));
  logger.info('sent', { success: res.successCount, failure: res.failureCount, removedTokens: dead.length });
});
