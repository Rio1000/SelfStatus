// Firebase backend: Auth (Google or guest) + Cloud Firestore.
// Works on the free Spark plan — pictures are compressed in the browser and
// stored inline on the status document, so Cloud Storage isn't needed.
//
// Data model
//   users/{uid}                      { name }
//   groups/{groupId}                 { name, kind: 'group'|'direct', members[], memberNames{uid:name}, createdBy, createdAt }
//   groups/{groupId}/statuses/{uid}  { uid, name, kind, color, headline, needs[], capacity, image, note, until, setAt }
//
// The group id doubles as the invite code: it's random and unguessable, and
// firestore.rules only lets someone read a group by id and add *themselves*.

const V = '13.4.0';
const SDK = `https://www.gstatic.com/firebasejs/${V}`;

// Local development against the Firebase emulators: open the app with ?emulator
// (remembered for the tab). Only honoured on localhost.
const EMULATOR_KEY = 'selfstatus:emulator';
function wantsEmulator() {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return false;
  if (new URLSearchParams(location.search).has('emulator')) sessionStorage.setItem(EMULATOR_KEY, '1');
  return sessionStorage.getItem(EMULATOR_KEY) === '1';
}

const friendlyAuthError = (e) => ({
  'auth/popup-closed-by-user': null,
  'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this site, then try again.',
  'auth/cancelled-popup-request': null,
  'auth/operation-not-allowed': 'That sign-in method isn’t enabled in the Firebase console yet.',
  'auth/unauthorized-domain': `This domain (${location.hostname}) isn’t on the Firebase project’s authorized domains list.`,
  'auth/network-request-failed': 'Couldn’t reach Firebase. Check your connection.',
  'auth/credential-already-in-use': 'That Google account already has its own Self/Status profile.',
}[e?.code] ?? (e?.message || 'Sign-in failed.'));

export async function createFirebaseStore(config, { vapidKey = null } = {}) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
  ]);
  const {
    getAuth, onAuthStateChanged, signInAnonymously, signInWithPopup, signInWithRedirect,
    getRedirectResult, linkWithPopup, GoogleAuthProvider, signOut, connectAuthEmulator,
  } = A;
  const {
    getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where,
    onSnapshot, serverTimestamp, writeBatch, arrayUnion, arrayRemove, deleteField,
    connectFirestoreEmulator,
  } = F;

  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const emulated = wantsEmulator();
  if (emulated) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  const google = new GoogleAuthProvider();
  google.setCustomParameters({ prompt: 'select_account' });

  let me = null;       // { uid, name, email, guest }
  let myGroupIds = [];

  const toMillis = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : t ?? 0);
  const firstName = (s) => (s || '').trim().split(/\s+/)[0].slice(0, 32);

  /** Build `me` from the signed-in user and their users/{uid} profile. */
  async function loadMe(user) {
    const snap = await getDoc(doc(db, 'users', user.uid));
    let name = snap.exists() ? snap.data().name : null;
    if (!name && user.displayName) {
      name = firstName(user.displayName);
      await setDoc(doc(db, 'users', user.uid), { name }, { merge: true });
    }
    const notify = (snap.exists() && snap.data().notify) || 'all';
    me = { uid: user.uid, name: name || null, email: user.email || null, guest: user.isAnonymous, notify };
    return me;
  }

  // ---- Push notifications (Firebase Cloud Messaging) ----
  const TOKEN_KEY = 'selfstatus:pushToken';
  let messagingMod = null;
  let messaging = null;
  async function getMessagingOnce() {
    if (messaging) return { M: messagingMod, messaging };
    messagingMod = await import(`${SDK}/firebase-messaging.js`);
    if (!(await messagingMod.isSupported())) throw Object.assign(new Error('Push isn’t supported in this browser.'), { code: 'push/unsupported' });
    messaging = messagingMod.getMessaging(app);
    return { M: messagingMod, messaging };
  }
  async function swRegistration() {
    const url = new URL(`firebase-messaging-sw.js?config=${encodeURIComponent(JSON.stringify(config))}`, location.href);
    const reg = await navigator.serviceWorker.register(url, { scope: './' });
    await navigator.serviceWorker.ready;
    return reg;
  }
  async function registerToken() {
    const { M, messaging: msg } = await getMessagingOnce();
    const token = await M.getToken(msg, { serviceWorkerRegistration: await swRegistration(), ...(vapidKey ? { vapidKey } : {}) });
    if (!token) throw new Error('No push token was issued.');
    const previous = localStorage.getItem(TOKEN_KEY);
    if (previous && previous !== token) await deleteDoc(doc(db, 'users', me.uid, 'tokens', previous)).catch(() => {});
    await setDoc(doc(db, 'users', me.uid, 'tokens', token), { createdAt: serverTimestamp(), ua: navigator.userAgent.slice(0, 300) });
    localStorage.setItem(TOKEN_KEY, token);
    return token;
  }

  // A full-page redirect only works reliably where the app is served from the
  // auth domain itself (Firebase Hosting). Elsewhere, such as GitHub Pages,
  // browsers that partition third-party storage lose the result, so ask for pop-ups instead.
  const onAuthDomain = location.hostname === config.authDomain
    || location.hostname === `${config.projectId}.web.app`;

  async function withPopupFallback(popupFn, redirectFn) {
    try {
      return await popupFn();
    } catch (e) {
      const blocked = e?.code === 'auth/popup-blocked' || e?.code === 'auth/operation-not-supported-in-this-environment';
      if (blocked && onAuthDomain) {
        await redirectFn();
        return new Promise(() => {}); // page is navigating away
      }
      throw e;
    }
  }

  return {
    mode: 'firebase',
    emulated,
    canSignIn: true,
    authError: friendlyAuthError,

    /** Resolves with the signed-in profile, or null if nobody is signed in yet. */
    async init() {
      try { await getRedirectResult(auth); } catch (e) { console.warn('redirect sign-in', e); }
      const user = await new Promise((resolve) => {
        const off = onAuthStateChanged(auth, (u) => { off(); resolve(u); });
      });
      return user ? loadMe(user) : null;
    },

    async signInWithGoogle() {
      const cred = await withPopupFallback(
        () => signInWithPopup(auth, google),
        () => signInWithRedirect(auth, google),
      );
      return loadMe(cred.user);
    },

    async signInAsGuest() {
      const cred = await signInAnonymously(auth);
      return loadMe(cred.user);
    },

    /** Turn a guest account into a Google account, keeping the same uid and circles. */
    async linkGoogle() {
      const cred = await linkWithPopup(auth.currentUser, google);
      await cred.user.reload();
      me.email = cred.user.email;
      me.guest = false;
      return me;
    },

    async signOut() {
      await this.disablePush().catch(() => {});
      await signOut(auth);
    },

    listProfiles: () => [],

    // ---- notifications ----
    remotePush: true,

    async pushSupported() {
      if (!('Notification' in window) || !('serviceWorker' in navigator)) return false;
      try { await getMessagingOnce(); return true; } catch { return false; }
    },

    pushEnabled() {
      return !!localStorage.getItem(TOKEN_KEY) && Notification.permission === 'granted';
    },

    async enablePush() {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw Object.assign(new Error('Notifications are blocked for this site in your browser settings.'), { code: 'push/denied' });
      await registerToken();
    },

    async disablePush() {
      const token = localStorage.getItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
      if (token) await deleteDoc(doc(db, 'users', me.uid, 'tokens', token)).catch(() => {});
      try { const { M, messaging: msg } = await getMessagingOnce(); await M.deleteToken(msg); } catch {}
    },

    /** Tokens rotate; re-register quietly on each visit if push is on. */
    async refreshPush() {
      if (!this.pushEnabled()) return;
      try { await registerToken(); } catch (e) { console.warn('push refresh', e); }
    },

    async onForegroundMessage(cb) {
      if (!this.pushEnabled()) return;
      try { const { M, messaging: msg } = await getMessagingOnce(); M.onMessage(msg, cb); } catch {}
    },

    notifyPref: () => me?.notify || 'all',

    async setNotifyPref(pref) {
      me.notify = pref;
      await setDoc(doc(db, 'users', me.uid), { notify: pref }, { merge: true });
    },

    async setName(name) {
      me.name = name;
      await setDoc(doc(db, 'users', me.uid), { name }, { merge: true });
      // Keep the name shown in every circle (and on live statuses) in step.
      if (myGroupIds.length) {
        const batch = writeBatch(db);
        for (const gid of myGroupIds) batch.update(doc(db, 'groups', gid), { [`memberNames.${me.uid}`]: name });
        await batch.commit();
      }
      await Promise.all(myGroupIds.map(async (gid) => {
        const ref = doc(db, 'groups', gid, 'statuses', me.uid);
        const snap = await getDoc(ref);
        if (snap.exists()) await updateDoc(ref, { name });
      }));
      return me;
    },

    me: () => me,

    watchGroups(cb) {
      const q = query(collection(db, 'groups'), where('members', 'array-contains', me.uid));
      return onSnapshot(q, (snap) => {
        const groups = snap.docs
          .map((d) => ({ id: d.id, ...d.data(), createdAt: toMillis(d.data().createdAt) || Date.now() }))
          .sort((a, b) => a.createdAt - b.createdAt);
        myGroupIds = groups.map((g) => g.id);
        cb(groups);
      }, (err) => console.error('groups listener', err));
    },

    watchStatuses(groupId, cb) {
      // Right after creating or joining a circle, the group change is still only
      // local; the rules (which read the server copy) refuse until it commits, and
      // a refused listener stays dead. So retry a few times before giving up.
      let off = () => {};
      let stopped = false;
      let attempt = 0;
      const listen = () => {
        off = onSnapshot(collection(db, 'groups', groupId, 'statuses'), (snap) => {
          attempt = 0;
          const out = {};
          snap.forEach((d) => {
            const s = d.data();
            out[d.id] = { ...s, setAt: toMillis(s.setAt) || Date.now(), until: toMillis(s.until) };
          });
          cb(out);
        }, (err) => {
          if (!stopped && err?.code === 'permission-denied' && attempt < 6) {
            setTimeout(() => { if (!stopped) listen(); }, 400 * 2 ** attempt++);
          } else {
            console.error('status listener', err);
          }
        });
      };
      listen();
      return () => { stopped = true; off(); };
    },

    async createGroup({ name, kind }) {
      const ref = doc(collection(db, 'groups'));
      await setDoc(ref, {
        name, kind,
        members: [me.uid],
        memberNames: { [me.uid]: me.name },
        createdBy: me.uid,
        createdAt: serverTimestamp(),
      });
      return ref.id;
    },

    async getGroup(id) {
      try {
        const snap = await getDoc(doc(db, 'groups', id));
        return snap.exists() ? { id, ...snap.data() } : null;
      } catch {
        return null;
      }
    },

    async joinGroup(id) {
      const ref = doc(db, 'groups', id);
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new Error('That invite link doesn’t match any circle.');
      const g = snap.data();
      if (g.members.includes(me.uid)) return { id, ...g };
      if (g.kind === 'direct' && g.members.length >= 2) throw new Error('This one-on-one already has two people.');
      await updateDoc(ref, { members: arrayUnion(me.uid), [`memberNames.${me.uid}`]: me.name });
      return { id, ...g };
    },

    async leaveGroup(id) {
      await deleteDoc(doc(db, 'groups', id, 'statuses', me.uid)).catch(() => {});
      await updateDoc(doc(db, 'groups', id), {
        members: arrayRemove(me.uid),
        [`memberNames.${me.uid}`]: deleteField(),
      });
    },

    async publishStatus(groupIds, status) {
      const batch = writeBatch(db);
      for (const gid of groupIds) {
        batch.set(doc(db, 'groups', gid, 'statuses', me.uid), {
          ...status,
          uid: me.uid,
          name: me.name,
          setAt: serverTimestamp(),
        });
      }
      await batch.commit();
    },

    async clearStatus(groupIds) {
      if (!groupIds.length) return;
      const batch = writeBatch(db);
      for (const gid of groupIds) batch.delete(doc(db, 'groups', gid, 'statuses', me.uid));
      await batch.commit();
    },
  };
}
