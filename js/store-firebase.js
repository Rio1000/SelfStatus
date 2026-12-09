// Firebase backend: Anonymous Auth + Cloud Firestore.
// Works on the free Spark plan — pictures are compressed in the browser and
// stored inline on the status document, so Cloud Storage isn't needed.
//
// Data model
//   groups/{groupId}                 { name, kind: 'group'|'direct', members[], memberNames{uid:name}, createdBy, createdAt }
//   groups/{groupId}/statuses/{uid}  { uid, name, kind, color, headline, needs[], capacity, image, note, until, setAt }
//
// The group id doubles as the invite code: it's random and unguessable, and
// firestore.rules only lets someone read a group by id and add *themselves*.

const V = '13.4.0';
const SDK = `https://www.gstatic.com/firebasejs/${V}`;

export async function createFirebaseStore(config) {
  const [{ initializeApp }, authMod, fs] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
  ]);
  const { getAuth, signInAnonymously, onAuthStateChanged } = authMod;
  const {
    getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where,
    onSnapshot, serverTimestamp, writeBatch, arrayUnion, arrayRemove, deleteField,
  } = fs;

  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);

  const NAME_KEY = 'selfstatus:name';
  let me = null;
  let myGroupIds = [];

  const toMillis = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : t ?? 0);

  return {
    mode: 'firebase',

    async init() {
      const user = await new Promise((resolve, reject) => {
        const off = onAuthStateChanged(auth, (u) => {
          if (u) { off(); resolve(u); }
        }, reject);
        signInAnonymously(auth).catch((e) => { off(); reject(e); });
      });
      const name = localStorage.getItem(NAME_KEY);
      me = { uid: user.uid, name: name || null };
      return me.name ? me : null;
    },

    listProfiles: () => [],

    async setName(name) {
      me.name = name;
      localStorage.setItem(NAME_KEY, name);
      // Keep the name shown in every circle (and on live statuses) in step.
      const batch = writeBatch(db);
      for (const gid of myGroupIds) {
        batch.update(doc(db, 'groups', gid), { [`memberNames.${me.uid}`]: name });
      }
      await batch.commit();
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
          .map((d) => ({ id: d.id, ...d.data(), createdAt: toMillis(d.data().createdAt) }))
          .sort((a, b) => a.createdAt - b.createdAt);
        myGroupIds = groups.map((g) => g.id);
        cb(groups);
      }, (err) => console.error('groups listener', err));
    },

    watchStatuses(groupId, cb) {
      return onSnapshot(collection(db, 'groups', groupId, 'statuses'), (snap) => {
        const out = {};
        snap.forEach((d) => {
          const s = d.data();
          out[d.id] = { ...s, setAt: toMillis(s.setAt), until: toMillis(s.until) };
        });
        cb(out);
      }, (err) => console.error('status listener', err));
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
      const batch = writeBatch(db);
      for (const gid of groupIds) batch.delete(doc(db, 'groups', gid, 'statuses', me.uid));
      await batch.commit();
    },
  };
}
