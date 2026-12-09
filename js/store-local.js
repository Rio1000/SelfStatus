// Local backend: everything lives in this browser's localStorage.
// Each browser *tab* is its own person (identity is kept in sessionStorage),
// so you can open two tabs and invite one from the other to try it out.
// Tabs stay in sync through the `storage` event.

const DATA_KEY = 'selfstatus:data';
const PROFILES_KEY = 'selfstatus:profiles';
const SESSION_KEY = 'selfstatus:me';

const rid = (n = 20) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
};

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

const LOCAL_PREFS = () => ({ quiet: { on: false, from: '22:00', to: '07:00', needs: true }, reminders: true, widgetKey: null });

export function createLocalStore() {
  const listeners = new Set();
  let me = null;

  const data = () => read(DATA_KEY, { groups: {}, statuses: {} });
  const save = (d) => {
    try {
      write(DATA_KEY, d);
    } catch (e) {
      throw new Error('Browser storage is full — try a smaller picture.');
    }
    emit();
  };
  const emit = () => listeners.forEach((fn) => fn());

  window.addEventListener('storage', (e) => {
    if (e.key === DATA_KEY) emit();
  });

  const subscribe = (fn) => {
    listeners.add(fn);
    fn();
    return () => listeners.delete(fn);
  };

  return {
    mode: 'local',

    async init() {
      const uid = sessionStorage.getItem(SESSION_KEY);
      const profiles = read(PROFILES_KEY, {});
      if (uid && profiles[uid]) me = { uid, name: profiles[uid].name, ...LOCAL_PREFS() };
      return me;
    },

    listProfiles() {
      return Object.entries(read(PROFILES_KEY, {})).map(([uid, p]) => ({ uid, name: p.name }));
    },

    async useProfile(uid) {
      const profiles = read(PROFILES_KEY, {});
      if (!profiles[uid]) throw new Error('Unknown profile');
      sessionStorage.setItem(SESSION_KEY, uid);
      me = { uid, name: profiles[uid].name, ...LOCAL_PREFS() };
      return me;
    },

    async setName(name) {
      const profiles = read(PROFILES_KEY, {});
      if (!me) {
        me = { uid: 'u_' + rid(12), name, ...LOCAL_PREFS() };
        sessionStorage.setItem(SESSION_KEY, me.uid);
      }
      me.name = name;
      profiles[me.uid] = { name };
      write(PROFILES_KEY, profiles);

      const d = data();
      for (const g of Object.values(d.groups)) {
        if (g.members.includes(me.uid)) g.memberNames[me.uid] = name;
      }
      for (const byUser of Object.values(d.statuses)) {
        if (byUser[me.uid]) byUser[me.uid].name = name;
      }
      save(d);
      return me;
    },

    me: () => me,

    // ---- notifications (this browser only: shown while the app is open) ----
    remotePush: false,
    pushSupported: async () => 'Notification' in window,
    pushEnabled: () => localStorage.getItem('selfstatus:localNotify') === '1' && Notification.permission === 'granted',
    async enablePush() {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw Object.assign(new Error('Notifications are blocked for this site in your browser settings.'), { code: 'push/denied' });
      localStorage.setItem('selfstatus:localNotify', '1');
    },
    async disablePush() { localStorage.removeItem('selfstatus:localNotify'); },
    async refreshPush() {},
    async onForegroundMessage() {},
    notifyPref: () => localStorage.getItem('selfstatus:notifyPref') || 'all',
    async setNotifyPref(pref) { localStorage.setItem('selfstatus:notifyPref', pref); },

    watchGroups(cb) {
      return subscribe(() => {
        const d = data();
        cb(Object.values(d.groups).filter((g) => g.members.includes(me.uid)).sort((a, b) => a.createdAt - b.createdAt));
      });
    },

    watchStatuses(groupId, cb) {
      return subscribe(() => {
        const d = data();
        const g = d.groups[groupId];
        if (!g || !g.members.includes(me.uid)) return cb({});
        cb({ ...(d.statuses[groupId] || {}) });
      });
    },

    async createGroup({ name, kind }) {
      const d = data();
      const id = rid();
      d.groups[id] = {
        id, name, kind,
        members: [me.uid],
        memberNames: { [me.uid]: me.name },
        createdBy: me.uid,
        createdAt: Date.now(),
      };
      save(d);
      return id;
    },

    async getGroup(id) {
      return data().groups[id] || null;
    },

    async joinGroup(id) {
      const d = data();
      const g = d.groups[id];
      if (!g) throw new Error('That invite link doesn’t match any circle.');
      if (g.members.includes(me.uid)) return g;
      if (g.kind === 'direct' && g.members.length >= 2) throw new Error('This one-on-one already has two people.');
      g.members.push(me.uid);
      g.memberNames[me.uid] = me.name;
      save(d);
      return g;
    },

    async leaveGroup(id) {
      const d = data();
      const g = d.groups[id];
      if (!g) return;
      g.members = g.members.filter((u) => u !== me.uid);
      delete g.memberNames[me.uid];
      if (d.statuses[id]) delete d.statuses[id][me.uid];
      if (!g.members.length) { delete d.groups[id]; delete d.statuses[id]; }
      save(d);
    },

    async publishStatus(groupIds, status, { history = true } = {}) {
      const d = data();
      const doc = { ...status, uid: me.uid, name: me.name, setAt: Date.now() };
      for (const gid of groupIds) {
        if (!d.groups[gid]?.members.includes(me.uid)) continue;
        (d.statuses[gid] ||= {})[me.uid] = doc;
      }
      if (history) {
        const n = new Date();
        const day = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
        const month = (((d.history ||= {})[me.uid] ||= {})[day.slice(0, 7)] ||= {});
        (month[day] ||= []).push({ c: status.color, k: status.kind, h: status.headline || '', t: Date.now() });
      }
      save(d);
    },

    async getHistory(month) {
      return { ...(data().history?.[me.uid]?.[month] || {}) };
    },

    // Quiet hours, reminders, routines and the widget run on the server: sync mode only.
    async setPrefs(prefs) { Object.assign(me, prefs); },
    routinesSupported: false,
    watchRoutines(cb) { cb([]); return () => {}; },
    async addRoutine() { throw new Error('Routines need sync mode.'); },
    async removeRoutine() {},
    widgetSupported: false,

    watchReactions(groupId, cb) {
      return subscribe(() => cb(Object.values(data().reactions?.[groupId] || {})));
    },

    async react(groupId, author, forSetAt, { emoji = null, got = false }) {
      const d = data();
      const all = ((d.reactions ||= {})[groupId] ||= {});
      const id = `${author}_${me.uid}`;
      if (!emoji && !got) delete all[id];
      else all[id] = { id, author, reactor: me.uid, name: me.name, emoji, got, for: forSetAt, at: Date.now() };
      save(d);
    },

    async sendHomeSafe(groupIds) {
      const d = data();
      for (const gid of groupIds) {
        ((d.nudges ||= {})[gid] ||= []).unshift({ id: rid(8), from: me.uid, fromName: me.name, to: 'all', type: 'safe', at: Date.now() });
        d.nudges[gid] = d.nudges[gid].slice(0, 20);
      }
      save(d);
    },

    // ---- cozy features ----

    async sendNudge(groupId, to = 'all') {
      const d = data();
      ((d.nudges ||= {})[groupId] ||= []).unshift({ id: rid(8), from: me.uid, fromName: me.name, to, at: Date.now() });
      d.nudges[groupId] = d.nudges[groupId].slice(0, 20);
      save(d);
    },

    watchNudges(groupId, cb) {
      return subscribe(() => cb([...(data().nudges?.[groupId] || [])]));
    },

    watchCountdowns(groupId, cb) {
      return subscribe(() => cb(Object.values(data().countdowns?.[groupId] || {})));
    },

    async addCountdown(groupId, { title, date, yearly }) {
      const d = data();
      const id = rid(8);
      ((d.countdowns ||= {})[groupId] ||= {})[id] = { id, title, date, yearly, createdBy: me.uid, createdAt: Date.now() };
      save(d);
    },

    async removeCountdown(groupId, id) {
      const d = data();
      if (d.countdowns?.[groupId]) delete d.countdowns[groupId][id];
      save(d);
    },

    async setSince(groupId, ms) {
      const d = data();
      if (d.groups[groupId]) d.groups[groupId].since = ms;
      save(d);
    },

    async markDay(groupId, day) {
      const d = data();
      const days = ((d.days ||= {})[groupId] ||= {});
      if (days[day]?.[me.uid]) return;
      (days[day] ||= {})[me.uid] = true;
      save(d);
    },

    watchDays(groupId, fromDay, cb) {
      return subscribe(() => {
        const all = data().days?.[groupId] || {};
        cb(Object.fromEntries(Object.entries(all).filter(([day]) => day >= fromDay)));
      });
    },

    async getDays(groupId, from, to) {
      const all = data().days?.[groupId] || {};
      return Object.fromEntries(Object.entries(all).filter(([day]) => day >= from && day <= to));
    },

    async answerQuestion(groupId, day, text) {
      const d = data();
      (((d.answers ||= {})[groupId] ||= {})[day] ||= {})[me.uid] = { uid: me.uid, name: me.name, text, at: Date.now() };
      save(d);
    },

    watchAnswers(groupId, day, cb) {
      return subscribe(() => {
        const all = data().answers?.[groupId]?.[day] || {};
        const mine = all[me.uid] || null;
        cb({ mine, others: mine ? Object.values(all).filter((a) => a.uid !== me.uid) : [] });
      });
    },

    async clearStatus(groupIds) {
      const d = data();
      for (const gid of groupIds) if (d.statuses[gid]) delete d.statuses[gid][me.uid];
      save(d);
    },
  };
}
