// Namespace import, so a config file without the optional exports still loads.
import * as config from './firebase-config.js';
const { firebaseConfig = null, vapidKey = null } = config;
import { createLocalStore } from './store-local.js';
import { dayKey, questionFor, streakInfo, windowStart, countBack, upcoming, daysLabel, daysTogether } from './cozy.js';

/* ------------------------------------------------------------------ */
/* Vocabulary                                                          */
/* ------------------------------------------------------------------ */

const KINDS = {
  mind:  { label: 'Mind',   sub: 'mentally',      color: 'dusk',       placeholder: 'A bit foggy, but okay' },
  body:  { label: 'Body',   sub: 'physically',    color: 'rust', placeholder: 'Headache, taking it slow' },
  focus: { label: 'Focus',  sub: 'heads-down',    color: 'slate',      placeholder: 'Deep in a deadline' },
  detox: { label: 'Detox',  sub: 'offline',       color: 'ink',        placeholder: 'Phone in a drawer' },
  need:  { label: 'Need',   sub: 'asking',        color: 'ochre',      placeholder: 'Could use a hand' },
};

const SWATCHES = {
  dusk:       '#6e5a7e',
  rust:       '#b5543a',
  slate:      '#4f6d8a',
  ink:        '#23211e',
  ochre:      '#c8963e',
  moss:       '#6b7b4b',
  sage:       '#a3b18a',
  clay:       '#d7a9a0',
  fog:        '#c9c5bb',
  peach:      '#f2a98a',
  butter:     '#f3d27a',
  lilac:      '#b9a7d6',
  sky:        '#9cc3d9',
};

const NEEDS = ['Company', 'Quiet', 'A call', 'Food', 'A hand', 'Space', 'A hug', 'Patience'];
const CAPACITY = ['Empty', 'Low', 'Some', 'Good', 'Full'];

const DURATIONS = [
  { id: '30m', label: '30 min', ms: 30 * 60e3 },
  { id: '1h', label: '1 hour', ms: 60 * 60e3 },
  { id: '2h', label: '2 hours', ms: 120 * 60e3 },
  { id: '4h', label: '4 hours', ms: 240 * 60e3 },
  { id: 'tonight', label: 'Tonight' },
  { id: 'tomorrow', label: 'Tomorrow 9am' },
  { id: 'weekend', label: 'The weekend' },
  { id: 'custom', label: 'Pick a time' },
];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : SWATCHES.fog);
const safeImage = (s) => (typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(s) ? s : null);

function onColor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  return L > 0.32 ? '#1d1b18' : '#f3efe6';
}

function resolveUntil(id, customValue) {
  const now = new Date();
  const d = DURATIONS.find((x) => x.id === id);
  if (!d) return null;
  if (d.ms) return now.getTime() + d.ms;
  const t = new Date(now);
  if (id === 'tonight') { t.setHours(23, 59, 0, 0); return t.getTime(); }
  if (id === 'tomorrow') { t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0); return t.getTime(); }
  if (id === 'weekend') {
    // Until Monday 8am (if it's already the weekend, this coming Monday).
    const days = (8 - t.getDay()) % 7 || 7;
    t.setDate(t.getDate() + days); t.setHours(8, 0, 0, 0); return t.getTime();
  }
  if (id === 'custom') {
    const v = customValue ? new Date(customValue).getTime() : NaN;
    return Number.isFinite(v) ? v : null;
  }
  return null;
}

function fmtClock(ms) {
  const d = new Date(ms);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (sameDay) return time;
  if (d.toDateString() === tomorrow.toDateString()) return `tmrw ${time}`;
  return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

function fmtSpan(ms) {
  const m = Math.max(0, Math.round(ms / 60e3));
  if (m < 1) return '<1m';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function toLocalInput(ms) {
  const d = new Date(ms - new Date().getTimezoneOffset() * 60e3);
  return d.toISOString().slice(0, 16);
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

async function compressImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('That file isn’t an image.');
  const bmp = await createImageBitmap(file);
  let max = 640, q = 0.8, out = '';
  for (let i = 0; i < 5; i++) {
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    out = c.toDataURL('image/jpeg', q);
    if (out.length < 280_000) return out; // stay well inside Firestore's 1 MiB doc limit
    max = Math.round(max * 0.8); q -= 0.1;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

let store;
const state = {
  groups: [],
  statuses: {},       // groupId -> { uid -> status }
  selected: null,     // groupId
  unwatchers: new Map(),
  extras: {},         // groupId -> { nudges[], countdowns[], days{} }
  answers: null,      // { groupId, day, mine, others[], off }
  nudgeCooldown: new Map(),
};

const isLive = (s) => s && s.until && s.until > Date.now();

/** My most recent status across circles (they're usually identical copies). */
function myStatus() {
  const uid = store.me().uid;
  let best = null;
  for (const byUser of Object.values(state.statuses)) {
    const s = byUser[uid];
    if (s && (!best || (s.setAt || 0) > (best.setAt || 0))) best = s;
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

const REACTIONS = ['♥', '👀', '💪', '🫂', '😂'];

/** Reactions to one person's current status (in one circle, or several for your own card in the rail). */
function reactionsFor(groupIds, author) {
  const out = [];
  for (const gid of groupIds) {
    const s = state.statuses[gid]?.[author];
    if (!isLive(s)) continue;
    for (const r of state.extras[gid]?.reactions || []) {
      if (r.author === author && r.for === s.setAt && !out.some((o) => o.reactor === r.reactor)) out.push(r);
    }
  }
  return out;
}

function reactionsHTML(s, { author, self, groupId, list }) {
  if (!isLive(s)) return '';
  const uid = store.me().uid;
  // On someone else's card your own "got it" shows on the button, so the line
  // only names the others.
  const got = list.filter((r) => r.got && (self || !groupId || r.reactor !== uid));
  const byEmoji = new Map();
  for (const r of list) if (r.emoji) byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) || []), r.reactor === uid ? 'You' : r.name]);
  const gotLine = got.length
    ? `<p class="got-line"><span aria-hidden="true">🙋</span> ${esc(got.map((r) => r.name).join(', '))} ${got.length === 1 ? 'has' : 'have'} got it</p>` : '';
  if (self || !groupId) {
    const summary = [...byEmoji].map(([e, who]) => `<span title="${esc(who.join(', '))}">${e} ${esc(who.join(', '))}</span>`).join('');
    return `${gotLine}${summary ? `<div class="react-summary">${summary}</div>` : ''}`;
  }
  const mine = list.find((r) => r.reactor === uid);
  const buttons = REACTIONS.map((e) => {
    const who = byEmoji.get(e) || [];
    const on = mine?.emoji === e;
    return `<button class="react ${on ? 'on' : ''}" data-act="react" data-author="${esc(author)}" data-emoji="${e}" aria-pressed="${on}" title="${esc(who.join(', ') || 'React')}">${e}${who.length ? `<small>${who.length}</small>` : ''}</button>`;
  }).join('');
  const gotBtn = s.kind === 'need'
    ? `<button class="got ${mine?.got ? 'on' : ''}" data-act="got" data-author="${esc(author)}" aria-pressed="${!!mine?.got}">${mine?.got ? '🙋 You’ve got it' : '🙋 I’ve got it'}</button>` : '';
  return `${gotLine}<div class="reacts">${buttons}${gotBtn}</div>`;
}

function chipHTML(s, { name, self = false, nudgeTo = null, groupId = null, author = null, reactions = null } = {}) {
  const displayName = esc(name ?? s?.name ?? 'Someone');
  const you = self ? '<small>you</small>' : '';
  const nudge = nudgeTo ? nudgeButton(groupId, nudgeTo, 'chip-nudge') : '';
  const reacts = reactions ? reactionsHTML(s, { author, self, groupId, list: reactions }) : '';

  if (!s || !isLive(s)) {
    const lapsed = s && !isLive(s);
    return `
      <article class="chip blank ${lapsed ? 'lapsed' : ''} ${self ? 'self' : ''}">
        <div class="chip-swatch">
          <span class="chip-kind">${lapsed ? 'Lapsed' : 'Unset'}</span>
          <span class="chip-code">—</span>
        </div>
        <div class="chip-body">
          <h3 class="chip-name">${displayName}${you}</h3>
          <p class="chip-headline muted">${lapsed ? `Was ${esc(KINDS[s.kind]?.label.toLowerCase() || 'set')}, ended ${fmtSpan(Date.now() - s.until)} ago.` : 'No status shared.'}</p>
          ${nudge}
        </div>
      </article>`;
  }

  const kind = KINDS[s.kind] || KINDS.mind;
  const color = safeColor(s.color);
  const on = onColor(color);
  const img = safeImage(s.image);
  const left = s.until - Date.now();
  const detox = s.kind === 'detox';
  const big = detox ? 'Offline' : (s.kind === 'need' && !img ? 'Needs…' : '');
  const pips = Number.isInteger(s.capacity)
    ? `<dt>Capacity</dt><dd class="pips" title="${esc(CAPACITY[s.capacity])}">${'■'.repeat(s.capacity + 1)}${'□'.repeat(4 - s.capacity)}</dd>`
    : '';
  const needs = Array.isArray(s.needs) && s.needs.length
    ? `<div class="chip-needs">${s.needs.map((n) => `<span>${esc(n)}</span>`).join('')}</div>` : '';

  return `
    <article class="chip ${detox ? 'detox' : ''} ${self ? 'self' : ''}" style="--c:${color};--on:${on}">
      <div class="chip-swatch">
        <span class="chip-kind">${esc(kind.label)} · ${esc(kind.sub)}</span>
        ${img ? `<img src="${img}" alt="">` : ''}
        ${big && !img ? `<span class="chip-big">${big}</span>` : ''}
        <span class="chip-code">${color.toUpperCase()}</span>
      </div>
      <div class="chip-body">
        <h3 class="chip-name">${displayName}${you}</h3>
        ${s.headline ? `<p class="chip-headline">${esc(s.headline)}</p>` : ''}
        ${needs}
        ${s.note ? `<p class="chip-note">“${esc(s.note)}”</p>` : ''}
        <dl class="chip-meta">
          <dt>${detox ? 'Back' : 'Until'}</dt><dd>${fmtClock(s.until)}</dd>
          <dt>Left</dt><dd>${fmtSpan(left)}</dd>
          ${pips}
        </dl>
        ${reacts}
        ${nudge}
      </div>
    </article>`;
}

function circleTitle(g) {
  if (g.kind !== 'direct') return esc(g.name);
  const uid = store.me().uid;
  const other = g.members.find((m) => m !== uid);
  return other ? esc(g.memberNames?.[other] || 'Someone') : '<i>Waiting for someone</i>';
}

function renderRail() {
  const mine = myStatus();
  const meUid = store.me().uid;
  $('#my-chip').innerHTML = chipHTML(mine, {
    name: store.me().name, self: true, author: meUid, reactions: reactionsFor(state.groups.map((g) => g.id), meUid),
  });
  $('#clear-status').hidden = !isLive(mine);

  const list = $('#circle-list');
  $('#no-circles').hidden = state.groups.length > 0;
  list.innerHTML = state.groups.map((g, i) => {
    const byUser = state.statuses[g.id] || {};
    const dots = g.members.slice(0, 8).map((uid) => {
      const s = byUser[uid];
      return isLive(s) ? `<span style="--c:${safeColor(s.color)}"></span>` : '<span class="empty"></span>';
    }).join('');
    return `
      <li>
        <button data-circle="${esc(g.id)}" aria-current="${g.id === state.selected}">
          <span class="num">${String(i + 1).padStart(2, '0')}</span>
          <span class="cname">${circleTitle(g)}</span>
          <span class="dots">${dots}</span>
        </button>
      </li>`;
  }).join('');
}

function renderStage() {
  const stage = $('#stage');
  const g = state.groups.find((x) => x.id === state.selected);

  if (!g) {
    stage.innerHTML = `
      <div class="empty-stage">
        <p class="eyebrow">No. 02 — Circles</p>
        <h2 class="display">Let a few people<br><em>know how you are.</em></h2>
        <p class="muted">Start a group for flatmates, family or a team — or a one-on-one with someone close. Share the link; anyone who opens it can join.</p>
        <div class="mine-actions">
          <button class="btn" data-new="group">New group</button>
          <button class="btn ghost" data-new="direct">New one-on-one</button>
        </div>
      </div>`;
    return;
  }

  const uid = store.me().uid;
  const byUser = state.statuses[g.id] || {};
  const order = [uid, ...g.members.filter((m) => m !== uid)];
  const isGroup = g.kind !== 'direct';
  const chips = order.map((m) => chipHTML(byUser[m], {
    name: g.memberNames?.[m], self: m === uid, groupId: g.id, nudgeTo: isGroup && m !== uid ? m : null,
    author: m, reactions: reactionsFor([g.id], m),
  })).join('');
  const waiting = g.kind === 'direct' && g.members.length < 2;

  stage.innerHTML = `
    <div class="stage-head">
      <div>
        <p class="eyebrow">${g.kind === 'direct' ? 'One-on-one' : `Group · ${g.members.length} ${g.members.length === 1 ? 'person' : 'people'}`}</p>
        <h1>${circleTitle(g)}</h1>
      </div>
      <div class="stage-actions">
        ${waiting || g.kind !== 'direct' ? '<button class="link" data-act="invite">Copy invite link</button>' : ''}
        <button class="link" data-act="leave">Leave</button>
      </div>
    </div>
    ${waiting ? '<p class="muted small" style="margin-top:-12px;margin-bottom:24px">Send the invite link to the one person you want here. Once they join, it closes.</p>' : ''}
    ${waiting ? '' : circleBarHTML(g)}
    <div class="chips">${chips}</div>
    ${waiting ? '' : `<div class="extras">${questionHTML(g)}${countdownsHTML(g)}</div>`}`;
}

/* ---------- circle features: streak, together, nudges, question, countdowns ---------- */

function nudgeButton(groupId, to, cls = '') {
  const cooling = (state.nudgeCooldown.get(`${groupId}:${to}`) || 0) > Date.now();
  return `<button class="nudge ${cls}" data-act="nudge" data-to="${esc(to)}" ${cooling ? 'disabled' : ''}>
    <span aria-hidden="true">♥</span> ${cooling ? 'Sent' : 'Thinking of you'}</button>`;
}

/**
 * The part of a long streak that's older than the live window. Looked up once,
 * then remembered on this device, so after that it costs about one read a day.
 * Returns null while it's being looked up.
 */
const olderRuns = new Map(); // groupId -> { key, run }
function olderRunFor(g, edge) {
  const members = [...g.members].sort().join(',');
  const key = `${edge}|${members}`;
  const known = olderRuns.get(g.id);
  if (known?.key === key) return known.run;
  olderRuns.set(g.id, { key, run: null });
  const storageKey = `selfstatus:streak:${g.id}`;
  let cached = null;
  try {
    const c = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (c && c.members === members) cached = { end: c.end, run: c.run };
  } catch {}
  countBack((from, to) => store.getDays(g.id, from, to), g.members, edge, cached)
    .then((run) => {
      olderRuns.set(g.id, { key, run });
      try { localStorage.setItem(storageKey, JSON.stringify({ end: edge, run, members })); } catch {}
      if (g.id === state.selected) renderStage();
    })
    .catch((e) => { console.warn('streak history', e); olderRuns.set(g.id, { key, run: 0 }); });
  return null;
}

function circleBarHTML(g) {
  const uid = store.me().uid;
  const ex = state.extras[g.id] || {};
  const st = streakInfo(ex.days || {}, g.members);
  const total = st.streak + (st.edge ? olderRunFor(g, st.edge) || 0 : 0);
  const iDid = st.todayDone.includes(uid);
  const streak = `
    <div class="streak ${st.todayComplete ? 'lit' : ''}" title="Days in a row that everyone here checked in. Posting a status, sending a thought or answering the daily question counts.">
      <span class="streak-n">${total}</span>
      <span class="streak-l">day streak<small>${st.todayDone.length}/${g.members.length} in today${iDid ? '' : ' · not you yet'}</small></span>
    </div>`;
  const together = g.kind === 'direct' && g.members.length === 2
    ? `<button class="together" data-act="since" title="Change the date">
         <span class="streak-n">${daysTogether(g.since || g.createdAt)}</span>
         <span class="streak-l">days together<small>since ${new Date(g.since || g.createdAt).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}</small></span>
       </button>` : '';
  const other = g.members.find((m) => m !== uid);
  const nudgeAll = g.kind === 'direct'
    ? (other ? nudgeButton(g.id, other, 'bar-nudge') : '')
    : nudgeButton(g.id, 'all', 'bar-nudge').replace('Thinking of you', 'Thinking of you all');
  const recent = (ex.nudges || []).filter((n) => n.from !== uid && (n.to === uid || n.to === 'all') && Date.now() - n.at < 864e5);
  const lastHeart = recent.find((n) => n.type !== 'safe');
  const lastSafe = recent.find((n) => n.type === 'safe' && Date.now() - n.at < 12 * 3600e3);
  const ago = (n) => `<span class="muted">· ${fmtSpan(Date.now() - n.at)} ago</span>`;
  const lastLine = [
    lastSafe ? `<p class="last-nudge safe"><span aria-hidden="true">🏠</span> ${esc(lastSafe.fromName || 'Someone')} got home safe ${ago(lastSafe)}</p>` : '',
    lastHeart ? `<p class="last-nudge"><span aria-hidden="true">♥</span> ${esc(lastHeart.fromName || 'Someone')} is thinking of you ${ago(lastHeart)}</p>` : '',
  ].join('');
  return `<div class="circle-bar">${streak}${together}<div class="bar-end">${nudgeAll}</div></div>${lastLine}`;
}

function questionHTML(g) {
  const day = dayKey();
  const q = questionFor(g.id, day);
  const a = state.answers && state.answers.groupId === g.id && state.answers.day === day ? state.answers : { mine: null, others: [] };
  let body;
  if (a.mine) {
    const answered = new Set([store.me().uid, ...a.others.map((o) => o.uid)]);
    const waiting = g.members.filter((m) => !answered.has(m)).map((m) => g.memberNames?.[m] || 'Someone');
    body = `
      <ul class="answers">
        <li class="own"><b>You</b><p>${esc(a.mine.text)}</p></li>
        ${a.others.map((o) => `<li><b>${esc(g.memberNames?.[o.uid] || o.name || 'Someone')}</b><p>${esc(o.text)}</p></li>`).join('')}
      </ul>
      ${waiting.length ? `<p class="muted small">Waiting for ${esc(waiting.join(', '))}.</p>` : ''}
      <button class="link" data-act="answer">Edit my answer</button>`;
  } else {
    body = `
      <p class="muted small">Answers stay hidden until you’ve answered too.</p>
      <button class="btn" data-act="answer">Answer</button>`;
  }
  return `
    <section class="card question">
      <p class="eyebrow">Today’s question</p>
      <h3 class="q">${esc(q)}</h3>
      ${body}
    </section>`;
}

function countdownsHTML(g) {
  const list = upcoming((state.extras[g.id] || {}).countdowns || []).slice(0, 6);
  const items = list.map((c) => `
    <li class="${c.days === 0 ? 'today' : ''}">
      <span class="cd-days">${c.days === 0 ? '★' : c.days}</span>
      <span class="cd-text"><b>${esc(c.title)}</b><small>${daysLabel(c.days)} · ${new Date(c.next).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}${c.yearly ? ' · every year' : ''}</small></span>
      <button class="cd-remove" data-countdown-remove="${esc(c.id)}" aria-label="Remove ${esc(c.title)}">×</button>
    </li>`).join('');
  return `
    <section class="card countdowns">
      <p class="eyebrow">Coming up</p>
      ${items ? `<ul class="cd-list">${items}</ul>` : '<p class="muted small">Birthdays, anniversaries, a trip, the end of a busy week — count down to them together.</p>'}
      <button class="link" data-act="add-countdown">+ Add countdown</button>
    </section>`;
}

/** Tick today's box for the streak in each circle (quietly; never blocks the action). */
function checkIn(groupIds) {
  const day = dayKey();
  for (const gid of groupIds) {
    if (state.extras[gid]?.days?.[day]?.[store.me().uid]) continue;
    store.markDay(gid, day).catch((e) => console.warn('check-in', e));
  }
}

/** Keep a listener on today's answers for the circle on screen (re-made at midnight or on switch). */
function ensureAnswerWatch() {
  const gid = state.selected;
  const day = dayKey();
  if (state.answers && state.answers.groupId === gid && state.answers.day === day) return;
  state.answers?.off?.();
  state.answers = null;
  if (!gid) return;
  const entry = { groupId: gid, day, mine: null, others: [], off: null };
  state.answers = entry;
  entry.off = store.watchAnswers(gid, day, ({ mine, others }) => {
    if (state.answers !== entry) return;
    entry.mine = mine;
    entry.others = others;
    renderStage();
  });
}

function render() {
  ensureAnswerWatch();
  renderRail();
  renderStage();
  updateBadge();
}

/** App icon badge (installed app): how many people in your circles have a live Need nobody has picked up. */
function updateBadge() {
  if (!('setAppBadge' in navigator)) return;
  const uid = store.me().uid;
  const people = new Set();
  for (const g of state.groups) {
    for (const [author, s] of Object.entries(state.statuses[g.id] || {})) {
      if (author === uid || !isLive(s) || s.kind !== 'need') continue;
      if (reactionsFor([g.id], author).some((r) => r.got)) continue;
      people.add(author);
    }
  }
  (people.size ? navigator.setAppBadge(people.size) : navigator.clearAppBadge()).catch(() => {});
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

// Same wording as functions/notify.js (the server-sent push).
function notificationText(s, g) {
  const name = s.name || 'Someone';
  const left = fmtSpan(s.until - Date.now());
  const where = g && g.kind !== 'direct' ? ` · ${g.name}` : '';
  const headline = (s.headline || '').trim();
  if (s.kind === 'detox') return { title: `${name} is offline`, body: [`Back ${fmtClock(s.until)}`, headline].filter(Boolean).join(' — ') + where };
  if (s.kind === 'need') {
    const needs = (s.needs || []).join(', ');
    return { title: needs ? `${name} could use: ${needs}` : `${name} needs something`, body: [headline, `for ${left}`].filter(Boolean).join(' — ') + where };
  }
  return { title: `${name} · ${KINDS[s.kind]?.label || 'Status'}`, body: [headline, `for ${left}`].filter(Boolean).join(' — ') + where };
}

const wantsKind = (pref, kind) => pref !== 'off' && (pref !== 'needs' || kind === 'need');

/**
 * In-browser notifications: while the app is open but in the background, show a
 * notification when someone posts. Works without Cloud Functions. Uses the same
 * tag as server push, so the two never stack up on one device.
 */
const seenPosts = new Map(); // groupId -> Map(uid -> setAt)
async function noticeNewPosts(groupId, byUser) {
  const prev = seenPosts.get(groupId);
  const next = new Map(Object.entries(byUser).map(([u, st]) => [u, st.setAt]));
  seenPosts.set(groupId, next);
  if (!prev) return; // first load: just a baseline

  const uid = store.me().uid;
  const fresh = Object.entries(byUser).filter(([u, st]) => u !== uid && isLive(st) && prev.get(u) !== st.setAt);
  if (!fresh.length) return;
  if (document.visibilityState === 'visible') return; // they can see it already
  if (!store.pushEnabled() || !wantsKind(store.notifyPref(), fresh[0][1].kind)) return;

  const g = state.groups.find((x) => x.id === groupId);
  for (const [u, st] of fresh) {
    if (!wantsKind(store.notifyPref(), st.kind)) continue;
    const { title, body } = notificationText(st, g);
    const url = new URL(`?circle=${encodeURIComponent(groupId)}`, location.href).toString();
    const opts = { body, tag: `status-${u}`, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { url } };
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) await reg.showNotification(title, opts);
      else new Notification(title, opts);
    } catch (e) {
      console.warn('notification', e);
    }
  }
}

async function renderNotifySection() {
  const supported = await store.pushSupported();
  const on = supported && store.pushEnabled();
  const denied = 'Notification' in window && Notification.permission === 'denied';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;

  $('#notify-state').innerHTML = on
    ? `On for this device<small>${store.remotePush ? 'Push — arrives even when the app is closed' : 'Shown while the app is open in the background'}</small>`
    : `Off on this device<small>${denied ? 'Blocked in your browser’s site settings' : 'Choose what you want, then turn it on'}</small>`;

  const pref = store.notifyPref();
  document.querySelectorAll('#notify-pref input').forEach((i) => { i.checked = i.value === pref; });

  const btn = $('#notify-toggle');
  // "Turn on" is the main action here, so it gets the solid button; "Turn off" stays quiet.
  btn.innerHTML = on ? 'Turn off for this device' : '<span aria-hidden="true">🔔</span> Turn on for this device';
  btn.classList.toggle('ghost', on);
  btn.disabled = !supported || (denied && !on);

  let hint = '';
  if (!supported && ios && !standalone) hint = 'On iPhone and iPad: tap Share → Add to Home Screen, open Self/Status from there, then turn this on.';
  else if (!supported) hint = 'This browser can’t receive push notifications.';
  else if (denied) hint = 'Allow notifications for this site in your browser settings, then try again.';
  else hint = 'Your choice above applies to all your devices.';
  $('#notify-hint').textContent = hint;
}

function renderQuietSection() {
  const sec = $('#quiet-section');
  sec.hidden = store.mode !== 'firebase';
  if (sec.hidden) return;
  const me = store.me();
  const q = me.quiet || { on: false, from: '22:00', to: '07:00', needs: true };
  $('#quiet-on').checked = !!q.on;
  $('#quiet-from').value = q.from;
  $('#quiet-to').value = q.to;
  $('#quiet-needs').checked = q.needs !== false;
  $('#reminders-on').checked = me.reminders !== false;
  $('#quiet-hint').textContent = q.on ? `Quiet from ${q.from} to ${q.to}${q.needs !== false ? ', except Needs' : ''}.` : '';
}

/* ---------- iPhone widget (Scriptable) ---------- */

function renderWidgetSection() {
  const sec = $('#widget-section');
  sec.hidden = !store.widgetSupported;
  if (sec.hidden) return;
  const on = !!store.me().widgetKey;
  $('#widget-state').innerHTML = on ? 'On<small>Your private widget link is active</small>' : 'Off<small>A Home Screen widget with everyone’s colours and statuses</small>';
  $('#widget-reset').hidden = !on;
  $('#widget-remove').hidden = !on;
}

async function copyWidgetScript(key) {
  const url = `${store.widgetEndpoint()}?key=${encodeURIComponent(key)}`;
  const res = await fetch('widget/self-status.js', { cache: 'no-cache' });
  if (!res.ok) throw new Error('widget script missing');
  const script = (await res.text()).replace('__WIDGET_URL__', url).replace('__APP_URL__', new URL('./', location.href).toString());
  try {
    await navigator.clipboard.writeText(script);
    toast('Widget script copied — paste it into Scriptable');
  } catch {
    // Clipboard refused (some browsers): show it to copy by hand.
    const box = document.createElement('textarea');
    box.className = 'script-box';
    box.readOnly = true;
    box.value = script;
    $('#widget-hint').replaceChildren('Copy everything below, then paste it into Scriptable:', box);
    box.select();
  }
}

/* ---------- Your month ---------- */

const monthView = { month: null, data: {} };
const shiftMonth = (m, delta) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

async function openMonth(month) {
  monthView.month = month;
  const [y, m] = month.split('-').map(Number);
  $('#month-title').textContent = new Date(y, m - 1, 1).toLocaleDateString([], { month: 'long', year: 'numeric' });
  $('#month-next').disabled = month >= dayKey().slice(0, 7);
  $('#month-day').innerHTML = '';
  if (!$('#month-dialog').open) $('#month-dialog').showModal();
  $('#month-grid').innerHTML = '<p class="muted small">Loading…</p>';
  try {
    monthView.data = await store.getHistory(month);
  } catch (err) {
    console.error(err);
    monthView.data = {};
  }
  if (monthView.month !== month) return;
  renderMonth();
}

function renderMonth() {
  const [y, m] = monthView.month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const daysIn = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // Monday first
  const today = dayKey();
  const heads = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<span class="mh">${d}</span>`).join('');
  let cells = '<span class="mc blank"></span>'.repeat(lead);
  const kinds = {};
  let total = 0;
  for (let d = 1; d <= daysIn; d++) {
    const key = `${monthView.month}-${String(d).padStart(2, '0')}`;
    const list = monthView.data[key] || [];
    total += list.length;
    list.forEach((x) => { kinds[x.k] = (kinds[x.k] || 0) + 1; });
    const stripes = list.slice(-3).map((x) => `<i style="background:${safeColor(x.c)}"></i>`).join('');
    cells += `<button type="button" class="mc ${list.length ? 'has' : ''} ${key === today ? 'today' : ''}" data-day="${key}" ${key > today ? 'disabled' : ''}>
      <span class="mc-stripes">${stripes}</span><span class="mc-n">${d}</span></button>`;
  }
  $('#month-grid').innerHTML = heads + cells;
  const top = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0];
  $('#month-summary').textContent = total
    ? `${total} status${total === 1 ? '' : 'es'} this month${top ? ` · mostly ${KINDS[top[0]]?.label || top[0]}` : ''}.`
    : 'Nothing posted this month yet.';
}

function showMonthDay(day) {
  const list = monthView.data[day] || [];
  const label = new Date(`${day}T12:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  $('#month-day').innerHTML = `<p class="eyebrow">${esc(label)}</p>` + (list.length
    ? `<ul>${list.map((x) => `<li><i style="background:${safeColor(x.c)}"></i><b>${esc(KINDS[x.k]?.label || '')}</b> ${esc(x.h || '')}<span class="muted">${new Date(x.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></li>`).join('')}</ul>`
    : '<p class="muted small">No status that day.</p>');
}

/* ---------- Routines ---------- */

const DAY_NAMES = [['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6], ['Sun', 0]];
let routines = [];
let routinesOff = null;

function describeDays(days) {
  const set = new Set(days);
  if (set.size === 7) return 'Every day';
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return 'Weekdays';
  if (set.size === 2 && set.has(0) && set.has(6)) return 'Weekends';
  return DAY_NAMES.filter(([, n]) => set.has(n)).map(([l]) => l).join(', ');
}

/** "13:30" in the person's own clock style ("1:30 PM" or "13:30"). */
function clockOf(hm) {
  const [h, m] = String(hm).split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return String(hm);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function renderRoutines() {
  const names = (ids) => ids.map((id) => state.groups.find((g) => g.id === id)).filter(Boolean).map((g) => circleTitle(g)).join(', ') || '<i>no circles</i>';
  $('#routine-list').innerHTML = routines.length
    ? routines.map((r) => `
      <li style="--c:${safeColor(r.color)}">
        <span class="r-sw"></span>
        <span class="r-text"><b>${esc(KINDS[r.kind]?.label || r.kind)}${r.headline ? ` — ${esc(r.headline)}` : ''}</b>
          <small>${describeDays(r.days)} · ${esc(clockOf(r.start))}–${esc(clockOf(r.end))} · ${names(r.groups)}</small></span>
        <button type="button" class="cd-remove" data-routine-remove="${esc(r.id)}" aria-label="Remove routine">×</button>
      </li>`).join('')
    : '<li class="muted small">No routines yet.</li>';
}

function openRoutines() {
  if (!store.routinesSupported) { toast('Routines need sync mode (Firebase)'); return; }
  if (!state.groups.length) { toast('Make or join a circle first'); return; }
  const f = $('#routine-form');
  f.reset();
  $('#routine-error').textContent = '';
  $('#routine-kind').innerHTML = Object.entries(KINDS).map(([id, k], i) => `
    <label><input type="radio" name="rkind" value="${id}" ${i === 2 ? 'checked' : ''}><span>${k.label}</span></label>`).join('');
  $('#routine-colors').innerHTML = Object.entries(SWATCHES).map(([name, hex]) => `
    <label title="${name}"><input type="radio" name="rcolor" value="${hex}" ${hex === SWATCHES.slate ? 'checked' : ''}><span class="sw" style="--c:${hex}"></span></label>`).join('');
  $('#routine-days').innerHTML = DAY_NAMES.map(([l, n]) => `
    <label><input type="checkbox" name="rday" value="${n}" ${n >= 1 && n <= 5 ? 'checked' : ''}><span>${l}</span></label>`).join('');
  $('#routine-groups').innerHTML = state.groups.map((g) => `
    <label><input type="checkbox" name="rgroup" value="${esc(g.id)}" checked> ${circleTitle(g)}</label>`).join('');
  $('#routine-kind').onchange = (e) => {
    const r = $(`#routine-colors input[value="${SWATCHES[KINDS[e.target.value].color]}"]`);
    if (r) r.checked = true;
    $('#routine-headline').placeholder = KINDS[e.target.value].placeholder;
  };
  if (!routinesOff) routinesOff = store.watchRoutines((list) => { routines = list; renderRoutines(); });
  renderRoutines();
  $('#routines-dialog').showModal();
}

async function onAddRoutine(e) {
  e.preventDefault();
  const f = e.target;
  const err = $('#routine-error');
  err.textContent = '';
  const kind = f.querySelector('input[name="rkind"]:checked')?.value;
  const color = f.querySelector('input[name="rcolor"]:checked')?.value || SWATCHES[KINDS[kind].color];
  const days = [...f.querySelectorAll('input[name="rday"]:checked')].map((i) => Number(i.value));
  const groups = [...f.querySelectorAll('input[name="rgroup"]:checked')].map((i) => i.value);
  const start = $('#routine-start').value;
  const end = $('#routine-end').value;
  if (!days.length) { err.textContent = 'Pick at least one day.'; return; }
  if (!start || !end || start === end) { err.textContent = 'Choose a start and an end time.'; return; }
  if (!groups.length) { err.textContent = 'Choose at least one circle.'; return; }
  try {
    await store.addRoutine({ kind, color, headline: $('#routine-headline').value.trim().slice(0, 60), days, start, end, groups });
    toast(`Routine added — ${describeDays(days).toLowerCase()} at ${start}`);
    f.querySelector('#routine-headline').value = '';
  } catch (ex) {
    console.error(ex);
    err.textContent = ex.message || 'Couldn’t save that.';
  }
}

let foregroundHooked = false;
function hookForegroundMessages() {
  if (foregroundHooked || !store.pushEnabled()) return;
  foregroundHooked = true;
  store.onForegroundMessage((payload) => {
    const t = payload?.notification?.title;
    if (t) toast(t);
  });
}

function openCircleFromURL(href = location.href) {
  const id = new URL(href).searchParams.get('circle');
  if (!id) return;
  if (href === location.href) history.replaceState(null, '', location.pathname);
  if (state.groups.some((g) => g.id === id)) { state.selected = id; render(); }
  else state.pendingCircle = id;
}

/* ------------------------------------------------------------------ */
/* Subscriptions                                                       */
/* ------------------------------------------------------------------ */

function syncWatchers() {
  const ids = new Set(state.groups.map((g) => g.id));
  for (const [id, offs] of state.unwatchers) {
    if (!ids.has(id)) {
      offs.forEach((off) => off());
      state.unwatchers.delete(id);
      delete state.statuses[id];
      delete state.extras[id];
    }
  }
  for (const id of ids) {
    if (state.unwatchers.has(id)) continue;
    const ex = (state.extras[id] ||= { nudges: [], countdowns: [], days: {}, reactions: [] });
    state.unwatchers.set(id, [
      store.watchStatuses(id, (byUser) => {
        state.statuses[id] = byUser;
        render();
        noticeNewPosts(id, byUser);
      }),
      store.watchNudges(id, (list) => {
        ex.nudges = list;
        noticeNudges(id, list);
        if (id === state.selected) renderStage();
      }),
      store.watchCountdowns(id, (list) => {
        ex.countdowns = list;
        if (id === state.selected) renderStage();
      }),
      store.watchDays(id, windowStart(), (days) => {
        ex.days = days;
        if (id === state.selected) renderStage();
      }),
      store.watchReactions(id, (list) => {
        ex.reactions = list;
        noticeReactions(id, list);
        render();
      }),
    ]);
  }
}

/** Show a "thinking of you" when one arrives for me (toast, or a notification if the tab is hidden). */
const seenNudges = new Map(); // groupId -> Set(ids)
async function noticeNudges(groupId, list) {
  const prev = seenNudges.get(groupId);
  seenNudges.set(groupId, new Set(list.map((n) => n.id)));
  if (!prev) return; // baseline
  const uid = store.me().uid;
  const fresh = list.filter((n) => !prev.has(n.id) && n.from !== uid && (n.to === uid || n.to === 'all') && Date.now() - n.at < 10 * 60e3);
  for (const n of fresh) {
    const g = state.groups.find((x) => x.id === groupId);
    const safe = n.type === 'safe';
    const title = safe ? `${n.fromName || 'Someone'} got home safe` : `${n.fromName || 'Someone'} is thinking of you`;
    if (document.visibilityState === 'visible') { toast(`${safe ? '🏠' : '♥'} ${title}`); continue; }
    if (!store.pushEnabled() || store.notifyPref() === 'off') continue;
    const opts = {
      body: g && g.kind !== 'direct' ? g.name : (safe ? '🏠' : '♥'), tag: `${safe ? 'safe' : 'nudge'}-${n.from}`, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png',
      data: { url: new URL(`?circle=${encodeURIComponent(groupId)}`, location.href).toString() },
    };
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) await reg.showNotification(title, opts); else new Notification(title, opts);
    } catch (e) { console.warn('notification', e); }
  }
}

/** Someone reacted to my status, or said they've got my Need: a toast while the app is open. */
const seenReactions = new Map(); // groupId -> Map(id -> emoji|got)
function noticeReactions(groupId, list) {
  const uid = store.me().uid;
  const sig = (r) => `${r.emoji || ''}|${r.got}`;
  const prev = seenReactions.get(groupId);
  seenReactions.set(groupId, new Map(list.map((r) => [r.id || `${r.author}_${r.reactor}`, sig(r)])));
  if (!prev || document.visibilityState !== 'visible') return;
  for (const r of list) {
    const id = r.id || `${r.author}_${r.reactor}`;
    if (r.author !== uid || prev.get(id) === sig(r)) continue;
    const before = prev.get(id) || '|false';
    if (r.got && !before.endsWith('|true')) toast(`🙋 ${r.name} has got it`);
    else if (r.emoji && !before.startsWith(r.emoji)) toast(`${r.emoji} ${r.name} reacted to your status`);
  }
}

function startApp() {
  $('#onboard').hidden = true;
  $('#shell').hidden = false;
  $('#me-button').hidden = false;
  $('#me-button').textContent = store.me().name;
  $('#open-routines').hidden = !store.routinesSupported;

  store.watchGroups((groups) => {
    state.groups = groups;
    if (state.pendingCircle && groups.some((g) => g.id === state.pendingCircle)) {
      state.selected = state.pendingCircle;
      state.pendingCircle = null;
    }
    if (!groups.some((g) => g.id === state.selected)) state.selected = groups[0]?.id ?? null;
    syncWatchers();
    render();
  });

  // Countdown + expiry refresh.
  setInterval(render, 30_000);

  handleInviteInURL();
  openCircleFromURL();

  // Notifications: keep this device's push token fresh; show pushes that
  // arrive while the app is in front as a toast (the cards update live anyway).
  store.refreshPush();
  hookForegroundMessages();
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'open-circle') openCircleFromURL(e.data.url);
  });
}

/* ------------------------------------------------------------------ */
/* Composer                                                            */
/* ------------------------------------------------------------------ */

const composer = {
  image: null,
  colorTouched: false,
};

function buildComposer() {
  $('#kind-options').innerHTML = Object.entries(KINDS).map(([id, k], i) => `
    <label><input type="radio" name="kind" value="${id}" ${i === 0 ? 'checked' : ''}>
      <span>${k.label}<small>${k.sub}</small></span></label>`).join('');

  $('#need-options').innerHTML = NEEDS.map((n) => `
    <label><input type="checkbox" name="need" value="${esc(n)}"><span>${esc(n)}</span></label>`).join('');

  $('#swatch-options').innerHTML = Object.entries(SWATCHES).map(([name, hex]) => `
    <label title="${name}"><input type="radio" name="color" value="${hex}">
      <span class="sw" style="--c:${hex}" data-name="${name}"></span></label>`).join('') + `
    <label class="custom" title="Any colour" id="custom-swatch">
      <input type="color" id="custom-color" value="#8a7f6a">
      <span>ANY</span>
    </label>`;

  $('#capacity-options').innerHTML = CAPACITY.map((c, i) => `
    <label><input type="radio" name="capacity" value="${i}"><span>${c}</span></label>`).join('');

  $('#duration-options').innerHTML = DURATIONS.map((d) => `
    <label><input type="radio" name="duration" value="${d.id}"><span>${d.label}</span></label>`).join('');

  const form = $('#status-form');

  form.addEventListener('change', (e) => {
    if (e.target.name === 'kind') applyKind(e.target.value);
    if (e.target.name === 'color') {
      composer.colorTouched = true;
      $('#custom-swatch').classList.remove('active');
    }
    if (e.target.name === 'duration') {
      const custom = e.target.value === 'custom';
      $('#custom-until').hidden = !custom;
      if (custom && !$('#custom-until').value) $('#custom-until').value = toLocalInput(Date.now() + 3 * 3600e3);
      updateUntilHint();
    }
    if (e.target.id === 'custom-until') updateUntilHint();
  });

  $('#custom-color').addEventListener('input', (e) => {
    composer.colorTouched = true;
    form.querySelectorAll('input[name="color"]').forEach((r) => { r.checked = false; });
    $('#custom-swatch').classList.add('active');
    $('#custom-swatch').style.background = e.target.value;
  });

  $('#picture-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      composer.image = await compressImage(file);
      $('#picture-preview').hidden = false;
      $('#picture-preview').innerHTML = `<img src="${composer.image}" alt="Selected picture"><button type="button" class="link" id="remove-picture">Remove</button>`;
      $('#picture-label').textContent = 'Replace image';
    } catch (err) {
      $('#form-error').textContent = err.message;
    }
    e.target.value = '';
  });

  $('#picture-preview').addEventListener('click', (e) => {
    if (e.target.id !== 'remove-picture') return;
    composer.image = null;
    $('#picture-preview').hidden = true;
    $('#picture-label').textContent = 'Choose image';
  });

  form.addEventListener('submit', onPost);
}

function applyKind(kindId) {
  const k = KINDS[kindId];
  $('#headline').placeholder = k.placeholder;
  $('#needs-field').hidden = kindId !== 'need';
  $('#capacity-field').hidden = kindId === 'detox';
  $('#duration-legend').textContent = kindId === 'detox' ? 'Offline until' : 'For how long';
  if (!composer.colorTouched) {
    const r = $(`#swatch-options input[value="${SWATCHES[k.color]}"]`);
    if (r) r.checked = true;
  }
  updateUntilHint();
}

function updateUntilHint() {
  const f = $('#status-form');
  const d = f.duration.value;
  const until = d ? resolveUntil(d, $('#custom-until').value) : null;
  const detox = f.kind.value === 'detox';
  $('#until-hint').textContent = until
    ? (until <= Date.now() ? 'That time has already passed.' : `${detox ? 'Back' : 'Shown until'} ${fmtClock(until)} — ${fmtSpan(until - Date.now())} from now. It clears itself after that.`)
    : 'Required — statuses always expire, so nothing goes stale.';
}

function openComposer() {
  if (!state.groups.length) {
    toast('Make or join a circle first');
    openCreator('group');
    return;
  }
  const f = $('#status-form');
  const prev = myStatus();
  f.reset();
  composer.image = null;
  composer.colorTouched = false;
  $('#picture-preview').hidden = true;
  $('#picture-label').textContent = 'Choose image';
  $('#custom-until').hidden = true;
  $('#custom-swatch').classList.remove('active');
  $('#custom-swatch').style.background = '';
  $('#form-error').textContent = '';

  // Start from the previous status, if it's still running — easy to tweak.
  if (isLive(prev)) {
    f.kind.value = prev.kind;
    $('#headline').value = prev.headline || '';
    $('#note').value = prev.note || '';
    const r = $(`#swatch-options input[value="${prev.color}"]`);
    if (r) r.checked = true;
    composer.colorTouched = true;
    if (Number.isInteger(prev.capacity)) f.capacity.value = String(prev.capacity);
    (prev.needs || []).forEach((n) => { const c = $(`#need-options input[value="${CSS.escape(n)}"]`); if (c) c.checked = true; });
    if (safeImage(prev.image)) {
      composer.image = prev.image;
      $('#picture-preview').hidden = false;
      $('#picture-preview').innerHTML = `<img src="${prev.image}" alt="Selected picture"><button type="button" class="link" id="remove-picture">Remove</button>`;
      $('#picture-label').textContent = 'Replace image';
    }
  }
  applyKind(f.kind.value);

  const uid = store.me().uid;
  $('#audience-options').innerHTML = state.groups.map((g) => {
    const checked = !prev || !isLive(prev) || state.statuses[g.id]?.[uid] ? 'checked' : '';
    return `<label><input type="checkbox" name="audience" value="${esc(g.id)}" ${checked}> ${circleTitle(g)}</label>`;
  }).join('');

  $('#composer').showModal();
}

async function onPost(e) {
  e.preventDefault();
  const f = e.target;
  const err = $('#form-error');
  err.textContent = '';

  const kind = f.kind.value;
  const colorRadio = f.querySelector('input[name="color"]:checked');
  const color = colorRadio ? colorRadio.value : ($('#custom-swatch').classList.contains('active') ? $('#custom-color').value : SWATCHES[KINDS[kind].color]);
  const durationId = f.duration.value;
  const until = resolveUntil(durationId, $('#custom-until').value);
  const audience = [...f.querySelectorAll('input[name="audience"]:checked')].map((i) => i.value);

  if (!durationId) { err.textContent = 'Choose how long this status should last.'; return; }
  if (!until || until <= Date.now() + 60e3) { err.textContent = 'Pick a time at least a minute from now.'; return; }
  if (until > Date.now() + 30 * 864e5) { err.textContent = 'Keep it under 30 days.'; return; }
  if (!audience.length) { err.textContent = 'Choose at least one circle to share with.'; return; }

  const status = {
    kind,
    color: safeColor(color.toLowerCase()),
    headline: $('#headline').value.trim().slice(0, 60),
    note: $('#note').value.trim().slice(0, 280),
    until,
    image: composer.image || null,
    capacity: kind !== 'detox' && f.capacity.value !== '' ? Number(f.capacity.value) : null,
    needs: kind === 'need' ? [...f.querySelectorAll('input[name="need"]:checked')].map((i) => i.value) : [],
  };

  const btn = $('#post-status');
  btn.disabled = true;
  try {
    const uid = store.me().uid;
    const stale = state.groups.map((g) => g.id).filter((id) => !audience.includes(id) && state.statuses[id]?.[uid]);
    await store.publishStatus(audience, status);
    if (stale.length) await store.clearStatus(stale);
    checkIn(audience);
    $('#composer').close();
    toast(kind === 'detox' ? `Offline until ${fmtClock(until)}` : 'Status posted');
  } catch (ex) {
    console.error(ex);
    err.textContent = ex.message || 'Couldn’t post that. Try again.';
  } finally {
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------------ */
/* Circles: create / invite / join / leave                             */
/* ------------------------------------------------------------------ */

/** Your current status follows you into a circle you create or join. */
async function carryStatusInto(groupId) {
  const s = myStatus();
  if (!isLive(s)) return;
  const { uid, name, setAt, ...status } = s;
  await store.publishStatus([groupId], status, { history: false }).catch((e) => console.error(e));
}

let creatingKind = 'group';
function openCreator(kind) {
  creatingKind = kind;
  const direct = kind === 'direct';
  $('#create-title').textContent = direct ? 'New one-on-one' : 'New group';
  $('#create-name-field').hidden = direct;
  $('#create-name').required = !direct;
  $('#create-name').value = '';
  $('#create-explain').textContent = direct
    ? 'You’ll get a link to send to one person. When they open it, it becomes your private two-person circle, named after them.'
    : 'You’ll get an invite link to share. Anyone with the link can join and see statuses posted here.';
  $('#creator').showModal();
}

function inviteURL(id) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('join', id);
  return u.toString();
}

async function copyInvite(id) {
  const url = inviteURL(id);
  try {
    await navigator.clipboard.writeText(url);
    toast('Invite link copied');
  } catch {
    prompt('Copy this invite link:', url);
  }
}

async function handleInviteInURL() {
  const params = new URLSearchParams(location.search);
  const id = params.get('join');
  if (!id) return;
  history.replaceState(null, '', location.pathname);
  if (state.groups.some((g) => g.id === id)) { state.selected = id; render(); return; }

  const g = await store.getGroup(id);
  if (!g) { toast('That invite link isn’t valid'); return; }
  if (g.members?.includes(store.me().uid)) { state.selected = id; render(); return; }

  const host = g.memberNames?.[g.createdBy] || 'Someone';
  if (g.kind === 'direct') {
    $('#join-title').innerHTML = `A one-on-one with <em>${esc(host)}</em>`;
    $('#join-explain').textContent = g.members.length >= 2
      ? 'This one-on-one already has two people.'
      : `Just the two of you. ${host} will see the statuses you share here, and you’ll see theirs.`;
  } else {
    $('#join-title').innerHTML = esc(g.name);
    $('#join-explain').textContent = `${host} invited you. ${g.members.length} ${g.members.length === 1 ? 'person is' : 'people are'} here already.`;
  }
  $('#join-confirm').disabled = g.kind === 'direct' && g.members.length >= 2;
  $('#join-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await store.joinGroup(id);
      await carryStatusInto(id);
      state.selected = id;
      $('#joiner').close();
      toast('Joined');
      render();
    } catch (ex) {
      $('#join-explain').textContent = ex.message;
    }
  };
  $('#joiner').showModal();
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */

function wire() {
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;

    if (t.matches('[data-close]')) { t.closest('dialog').close(); return; }
    if (t.dataset.new) { openCreator(t.dataset.new); return; }
    if (t.dataset.circle) { state.selected = t.dataset.circle; render(); return; }

    if (t.dataset.act === 'invite') { copyInvite(state.selected); return; }

    if (t.dataset.act === 'nudge') {
      const gid = state.selected;
      const to = t.dataset.to;
      const key = `${gid}:${to}`;
      if ((state.nudgeCooldown.get(key) || 0) > Date.now()) return;
      state.nudgeCooldown.set(key, Date.now() + 30_000);
      setTimeout(renderStage, 30_100);
      renderStage();
      try {
        await store.sendNudge(gid, to);
        checkIn([gid]);
        toast('♥ Sent');
      } catch (err) {
        console.error(err);
        state.nudgeCooldown.delete(key);
        renderStage();
        toast('Couldn’t send that');
      }
      return;
    }

    if (t.dataset.act === 'react' || t.dataset.act === 'got') {
      const gid = state.selected;
      const author = t.dataset.author;
      const s = state.statuses[gid]?.[author];
      if (!isLive(s)) return;
      const mine = reactionsFor([gid], author).find((r) => r.reactor === store.me().uid);
      const next = { emoji: mine?.emoji || null, got: !!mine?.got };
      if (t.dataset.act === 'react') next.emoji = mine?.emoji === t.dataset.emoji ? null : t.dataset.emoji;
      else next.got = !next.got;
      t.disabled = true;
      try {
        await store.react(gid, author, s.setAt, next);
        checkIn([gid]);
        if (t.dataset.act === 'got' && next.got) toast(`Told ${s.name || 'them'} you’ve got it`);
      } catch (err) {
        console.error(err);
        toast('Couldn’t send that');
      } finally {
        t.disabled = false;
      }
      return;
    }

    if (t.dataset.act === 'answer') {
      const day = dayKey();
      $('#question-text').textContent = questionFor(state.selected, day);
      $('#question-answer').value = state.answers?.mine?.text || '';
      $('#question-error').textContent = '';
      $('#question-form').dataset.day = day;
      $('#question-dialog').showModal();
      return;
    }

    if (t.dataset.act === 'add-countdown') {
      $('#countdown-form').reset();
      $('#countdown-error').textContent = '';
      $('#countdown-dialog').showModal();
      return;
    }

    if (t.dataset.countdownRemove) {
      const c = (state.extras[state.selected]?.countdowns || []).find((x) => x.id === t.dataset.countdownRemove);
      if (c && confirm(`Remove “${c.title}” for everyone in this circle?`)) {
        await store.removeCountdown(state.selected, c.id).catch((err) => { console.error(err); toast('Couldn’t remove that'); });
      }
      return;
    }

    if (t.dataset.act === 'since') {
      const g = state.groups.find((x) => x.id === state.selected);
      $('#since-date').value = dayKey(new Date(g?.since || g?.createdAt || Date.now()));
      $('#since-dialog').showModal();
      return;
    }
    if (t.dataset.act === 'leave') {
      const g = state.groups.find((x) => x.id === state.selected);
      if (g && confirm(`Leave “${g.kind === 'direct' ? 'this one-on-one' : g.name}”? Your status will be removed from it.`)) {
        await store.leaveGroup(g.id);
        toast('Left');
      }
    }
  });

  $('#set-status').addEventListener('click', openComposer);

  $('#home-safe').addEventListener('click', async () => {
    const ids = state.groups.map((g) => g.id);
    if (!ids.length) { toast('Make or join a circle first'); return; }
    const btn = $('#home-safe');
    btn.disabled = true;
    try {
      await store.sendHomeSafe(ids);
      checkIn(ids);
      toast(`🏠 Told ${ids.length === 1 ? 'your circle' : `all ${ids.length} circles`} you’re home safe`);
    } catch (err) {
      console.error(err);
      toast('Couldn’t send that');
    } finally {
      setTimeout(() => { btn.disabled = false; }, 30_000);
    }
  });

  $('#question-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('#question-answer').value.trim();
    if (!text) { $('#question-error').textContent = 'Write something first.'; return; }
    const gid = state.selected;
    try {
      await store.answerQuestion(gid, e.target.dataset.day, text.slice(0, 500));
      checkIn([gid]);
      $('#question-dialog').close();
      toast('Answer shared');
    } catch (err) {
      console.error(err);
      $('#question-error').textContent = 'Couldn’t save that. Try again.';
    }
  });

  $('#countdown-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('#countdown-title').value.trim();
    const value = $('#countdown-date').value; // YYYY-MM-DD
    if (!title || !value) { $('#countdown-error').textContent = 'Give it a name and a date.'; return; }
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(y, m - 1, d).getTime();
    const yearly = $('#countdown-yearly').checked;
    if (!yearly && date < new Date().setHours(0, 0, 0, 0)) { $('#countdown-error').textContent = 'That date has passed — tick “every year” for birthdays and anniversaries.'; return; }
    try {
      await store.addCountdown(state.selected, { title: title.slice(0, 60), date, yearly });
      $('#countdown-dialog').close();
      toast('Countdown added');
    } catch (err) {
      console.error(err);
      $('#countdown-error').textContent = 'Couldn’t save that. Try again.';
    }
  });

  $('#since-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = $('#since-date').value;
    if (!value) return;
    const [y, m, d] = value.split('-').map(Number);
    const ms = new Date(y, m - 1, d).getTime();
    if (ms > Date.now()) return;
    try {
      await store.setSince(state.selected, ms);
      $('#since-dialog').close();
    } catch (err) {
      console.error(err);
      toast('Couldn’t save that');
    }
  });
  $('#clear-status').addEventListener('click', async () => {
    const uid = store.me().uid;
    const ids = state.groups.map((g) => g.id).filter((id) => state.statuses[id]?.[uid]);
    await store.clearStatus(ids);
    toast('Status cleared');
  });

  $('#create-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#create-name').value.trim();
    if (creatingKind === 'group' && !name) return;
    try {
      const id = await store.createGroup({ name: name || 'One-on-one', kind: creatingKind });
      await carryStatusInto(id);
      state.selected = id;
      $('#creator').close();
      render();
      copyInvite(id);
    } catch (ex) {
      console.error(ex);
      toast('Couldn’t create that');
    }
  });

  $('#me-button').addEventListener('click', () => {
    const me = store.me();
    $('#profile-name').value = me.name;
    $('#profile-error').textContent = '';
    const account = store.canSignIn;
    $('#profile-account').hidden = !account;
    if (account) {
      $('#profile-who').innerHTML = me.guest
        ? 'Guest<small>This browser only — link Google to keep it everywhere</small>'
        : `${esc(me.email || 'Google account')}<small>Signed in with Google</small>`;
      $('#link-google').hidden = !me.guest;
    }
    renderNotifySection();
    renderQuietSection();
    renderWidgetSection();
    const theme = document.documentElement.dataset.theme || 'cozy';
    document.querySelectorAll('#theme-picker input').forEach((i) => { i.checked = i.value === theme; });
    $('#profile-explain').textContent = store.mode === 'local'
      ? 'Local mode: this tab is one person. Open another tab to be someone else.'
      : 'Your name is shown to everyone in your circles.';
    $('#profile').showModal();
  });

  $('#link-google').addEventListener('click', async () => {
    $('#profile-error').textContent = '';
    try {
      const me = await store.linkGoogle();
      $('#profile-who').innerHTML = `${esc(me.email || 'Google account')}<small>Signed in with Google</small>`;
      $('#link-google').hidden = true;
      toast('Google account linked');
    } catch (e) {
      console.error(e);
      const msg = store.authError(e);
      if (msg) $('#profile-error').textContent = msg;
    }
  });

  $('#theme-picker').addEventListener('change', (e) => {
    const theme = e.target.value;
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('selfstatus:theme', theme); } catch {}
    document.querySelector('meta[name="theme-color"]').content = theme === 'cozy' ? '#fdf5ec' : '#efebe2';
  });

  $('#notify-pref').addEventListener('change', async (e) => {
    try {
      await store.setNotifyPref(e.target.value);
      toast(e.target.value === 'off' ? 'Notifications paused' : e.target.value === 'needs' ? 'Only needs will notify you' : 'Every status will notify you');
    } catch (err) {
      console.error(err);
      $('#profile-error').textContent = 'Couldn’t save that preference.';
    }
  });

  const saveQuiet = async () => {
    const quiet = { on: $('#quiet-on').checked, from: $('#quiet-from').value || '22:00', to: $('#quiet-to').value || '07:00', needs: $('#quiet-needs').checked };
    try {
      await store.setPrefs({ quiet, reminders: $('#reminders-on').checked });
      $('#quiet-hint').textContent = quiet.on ? `Quiet from ${quiet.from} to ${quiet.to}${quiet.needs ? ', except Needs' : ''}.` : '';
    } catch (err) {
      console.error(err);
      $('#quiet-hint').textContent = 'Couldn’t save that.';
    }
  };
  ['#quiet-on', '#quiet-from', '#quiet-to', '#quiet-needs', '#reminders-on'].forEach((sel) => $(sel).addEventListener('change', saveQuiet));

  $('#widget-copy').addEventListener('click', async () => {
    const btn = $('#widget-copy');
    btn.disabled = true;
    try {
      const key = store.me().widgetKey || await store.resetWidgetKey();
      await copyWidgetScript(key);
    } catch (err) {
      console.error(err);
      $('#widget-hint').textContent = 'Couldn’t set up the widget. Try again.';
    } finally {
      btn.disabled = false;
      renderWidgetSection();
    }
  });
  $('#widget-reset').addEventListener('click', async () => {
    if (!confirm('Make a new private link? Widgets using the old script stop updating until you paste the new one.')) return;
    try { await copyWidgetScript(await store.resetWidgetKey()); } catch (err) { console.error(err); toast('Couldn’t do that'); }
    renderWidgetSection();
  });
  $('#widget-remove').addEventListener('click', async () => {
    if (!confirm('Turn off the widget? It will stop showing statuses.')) return;
    try { await store.removeWidgetKey(); toast('Widget turned off'); } catch (err) { console.error(err); toast('Couldn’t do that'); }
    renderWidgetSection();
  });

  $('#open-month').addEventListener('click', () => openMonth(dayKey().slice(0, 7)));
  $('#month-prev').addEventListener('click', () => openMonth(shiftMonth(monthView.month, -1)));
  $('#month-next').addEventListener('click', () => openMonth(shiftMonth(monthView.month, 1)));
  $('#month-grid').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-day]');
    if (cell) showMonthDay(cell.dataset.day);
  });

  $('#open-routines').addEventListener('click', openRoutines);
  $('#routine-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-routine-remove]');
    if (!b || !confirm('Remove this routine?')) return;
    await store.removeRoutine(b.dataset.routineRemove).catch((err) => { console.error(err); toast('Couldn’t remove that'); });
  });
  $('#routine-form').addEventListener('submit', onAddRoutine);

  $('#notify-toggle').addEventListener('click', async () => {
    const btn = $('#notify-toggle');
    btn.disabled = true;
    $('#notify-hint').textContent = '';
    try {
      if (store.pushEnabled()) {
        await store.disablePush();
        toast('Notifications off for this device');
      } else {
        await store.enablePush();
        hookForegroundMessages();
        toast('Notifications on');
      }
    } catch (e) {
      console.error(e);
      $('#notify-hint').textContent = /registration failed|push service/i.test(e.message || '')
        ? 'This browser wouldn’t set up push for this site. Check that notifications are allowed for it, then try again.'
        : (e.message || 'Couldn’t turn notifications on.');
      btn.disabled = false;
      return;
    }
    await renderNotifySection();
  });

  $('#sign-out').addEventListener('click', async () => {
    const me = store.me();
    if (me.guest && !confirm('Sign out of this guest account? Guest accounts can’t be signed back into — link Google first if you want to keep it.')) return;
    await store.signOut();
    location.replace(location.pathname);
  });

  $('#profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#profile-name').value.trim();
    if (!name) return;
    await store.setName(name);
    $('#me-button').textContent = name;
    $('#profile').close();
    render();
  });

  // Close dialogs by clicking the backdrop.
  document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => {
    if (e.target === d) d.close();
  }));
}

function showSignIn() {
  const section = $('#signin');
  section.hidden = false;
  if (new URLSearchParams(location.search).has('join')) {
    section.querySelector('.eyebrow').textContent = 'You’ve been invited — sign in to join';
  }
  const err = $('#signin-error');
  const run = async (fn) => {
    err.textContent = '';
    section.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const me = await fn();
      section.hidden = true;
      afterSignIn(me);
    } catch (e) {
      console.error(e);
      err.textContent = store.authError(e) || '';
    } finally {
      section.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  };
  $('#google-signin').onclick = () => run(() => store.signInWithGoogle());
  $('#guest-signin').onclick = () => run(() => store.signInAsGuest());
}

function afterSignIn(me) {
  if (me?.name) startApp();
  else showOnboarding();
}

function showOnboarding() {
  $('#onboard').hidden = false;
  $('#name-input').focus();

  const profiles = store.listProfiles();
  const box = $('#local-profiles');
  if (profiles.length) {
    box.hidden = false;
    box.innerHTML = `<p class="eyebrow" style="width:100%">Or continue as someone on this device</p>` +
      profiles.map((p) => `<button class="btn ghost" data-profile="${esc(p.uid)}">${esc(p.name)}</button>`).join('');
    box.onclick = async (e) => {
      const b = e.target.closest('[data-profile]');
      if (!b) return;
      await store.useProfile(b.dataset.profile);
      startApp();
    };
  }

  $('#name-form').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#name-input').value.trim();
    if (!name) return;
    await store.setName(name);
    startApp();
  };
}

async function boot() {
  let firebaseFailed = false;
  if (firebaseConfig) {
    try {
      const { createFirebaseStore } = await import('./store-firebase.js');
      store = await createFirebaseStore(firebaseConfig, { vapidKey });
    } catch (e) {
      console.error('Firebase failed to load; falling back to local mode.', e);
      firebaseFailed = true;
    }
  }
  if (!store) store = createLocalStore();

  let me = null;
  try {
    me = await store.init();
  } catch (e) {
    console.error(e);
    if (store.mode === 'firebase') {
      firebaseFailed = true;
      store = createLocalStore();
      me = await store.init();
    }
  }

  const tag = $('#mode-tag');
  tag.hidden = false;
  if (store.mode === 'firebase') {
    tag.textContent = store.emulated ? 'Synced · emulator' : 'Synced';
    tag.title = 'Statuses sync through Firebase.';
  } else if (firebaseFailed) {
    tag.textContent = 'Offline · local only';
    tag.classList.add('warn');
    tag.title = 'Firebase couldn’t be reached, so this is running on browser storage. Reload to try again.';
    toast('Couldn’t reach Firebase — running locally');
  } else {
    tag.textContent = 'Local · this device';
    tag.title = 'No Firebase config — data stays in this browser. Each tab is a separate person.';
  }

  buildComposer();
  wire();

  if (store.canSignIn && !me) showSignIn();
  else afterSignIn(me);
}

boot();
