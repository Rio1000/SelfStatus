// Self/Status — Home Screen and Lock Screen widget for Scriptable (iPhone).
//
// 1. Install Scriptable from the App Store.
// 2. In Self/Status: your name → iPhone widget → Copy widget script.
// 3. In Scriptable: + → paste → name it "Self/Status".
// 4. Home Screen: long-press → + → Scriptable → Add Widget, then long-press the
//    widget → Edit Widget → Script: Self/Status.
//
// The link below is private to you. Anyone with it can see your circles'
// statuses, so don't share this script. "New private link" in the app revokes it.

const WIDGET_URL = "__WIDGET_URL__";
const APP_URL = "__APP_URL__";

const LIGHT = { bg: "#fdf5ec", ink: "#3f2a20", soft: "#7a5d50", faint: "#a99087", accent: "#e8735a", chip: "#f7e9dc" };
const DARK = { bg: "#241a15", ink: "#f6ece3", soft: "#cdb8ab", faint: "#93807a", accent: "#f08a70", chip: "#33261f" };
const C = (k) => Color.dynamic(new Color(LIGHT[k]), new Color(DARK[k]));

async function load() {
  const fm = FileManager.local();
  const cachePath = fm.joinPath(fm.cacheDirectory(), "self-status-widget.json");
  try {
    const req = new Request(WIDGET_URL);
    req.timeoutInterval = 15;
    const data = await req.loadJSON();
    if (!data || data.error) throw new Error((data && data.error) || "No data");
    fm.writeString(cachePath, JSON.stringify(data));
    return data;
  } catch (e) {
    const message = String((e && e.message) || e);
    // A revoked link must stop showing anything, even the old copy.
    if (message === "unknown key") {
      if (fm.fileExists(cachePath)) fm.remove(cachePath);
      return { error: message, people: [], hearts: [] };
    }
    // Offline: show the last good copy, marked as old.
    if (fm.fileExists(cachePath)) {
      const data = JSON.parse(fm.readString(cachePath));
      data.stale = true;
      return data;
    }
    return { error: message, people: [], hearts: [] };
  }
}

function left(until) {
  const m = Math.max(0, Math.round((until - Date.now()) / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function describe(p) {
  return [p.label, p.headline || (p.needs && p.needs.join(", "))].filter(Boolean).join(" · ");
}

function dot(stack, hex, size) {
  const d = stack.addStack();
  d.size = new Size(size, size);
  d.cornerRadius = size / 2;
  d.backgroundColor = new Color(hex || "#c9c5bb");
}

function header(w, data, small) {
  const h = w.addStack();
  h.centerAlignContent();
  const t = h.addText("Self");
  t.font = Font.heavySystemFont(small ? 13 : 15);
  t.textColor = C("ink");
  const s = h.addText("/");
  s.font = Font.heavySystemFont(small ? 13 : 15);
  s.textColor = C("accent");
  const t2 = h.addText("Status");
  t2.font = Font.heavySystemFont(small ? 13 : 15);
  t2.textColor = C("ink");
  h.addSpacer();
  if (data.stale) {
    // Last good copy: say so, so an old Need isn't mistaken for a new one.
    const n = h.addText(data.needs > 0 ? `${data.needs} · offline` : "offline");
    n.font = Font.mediumSystemFont(10);
    n.textColor = C("faint");
  } else if (data.needs > 0) {
    const n = h.addText(`${data.needs} need${data.needs === 1 ? "" : "s"}`);
    n.font = Font.boldSystemFont(11);
    n.textColor = C("accent");
  }
}

function personRow(w, p, small) {
  const row = w.addStack();
  row.centerAlignContent();
  row.spacing = 7;
  dot(row, p.live ? p.color : null, small ? 10 : 12);
  const col = row.addStack();
  col.layoutVertically();
  const name = col.addText(p.self ? `${p.name} (you)` : p.name);
  name.font = Font.boldSystemFont(small ? 12 : 13);
  name.textColor = C("ink");
  name.lineLimit = 1;
  const line = p.live ? describe(p) : "No status";
  const sub = col.addText(line);
  sub.font = Font.mediumSystemFont(small ? 10 : 11);
  sub.textColor = p.kind === "need" && p.live ? C("accent") : C("soft");
  sub.lineLimit = 1;
  if (!small && p.live) {
    row.addSpacer();
    const l = row.addText(p.kind === "detox" ? `back in ${left(p.until)}` : left(p.until));
    l.font = Font.mediumMonospacedSystemFont(11);
    l.textColor = C("faint");
  }
}

function build(data) {
  const family = config.widgetFamily || "medium";
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + 10 * 60 * 1000);

  // Lock Screen widgets.
  if (family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    const n = w.addText(String(data.needs || 0));
    n.font = Font.heavySystemFont(22);
    n.centerAlignText();
    const l = w.addText(data.needs === 1 ? "need" : "needs");
    l.font = Font.mediumSystemFont(9);
    l.centerAlignText();
    return w;
  }
  if (family === "accessoryRectangular" || family === "accessoryInline") {
    const live = (data.people || []).filter((p) => p.live && !p.self).slice(0, family === "accessoryInline" ? 1 : 3);
    if (!live.length) w.addText("Self/Status · all quiet");
    for (const p of live) {
      const t = w.addText(`${p.name}: ${describe(p)}`);
      t.font = Font.semiboldSystemFont(12);
      t.lineLimit = 1;
    }
    return w;
  }

  w.backgroundColor = C("bg");
  const small = family === "small";
  w.setPadding(small ? 12 : 14, 14, small ? 12 : 14, 14);
  header(w, data, small);
  w.addSpacer(small ? 6 : 8);

  if (data.error) {
    const e = w.addText(data.error === "unknown key" ? "This widget link was turned off. Copy the script again from the app." : "Couldn’t load statuses.");
    e.font = Font.mediumSystemFont(12);
    e.textColor = C("soft");
    w.addSpacer();
    return w;
  }

  // Rows that fit: a medium widget has room for three people or two plus the
  // heart line at the bottom.
  const heart = (data.hearts || [])[0];
  const showHeart = heart && !small;
  const max = { small: 3, medium: showHeart ? 2 : 3, large: 7, extraLarge: 7 }[family] || 3;
  const people = (data.people || []).slice(0, max);
  if (!people.length) {
    const e = w.addText("Join a circle in the app to see people here.");
    e.font = Font.mediumSystemFont(12);
    e.textColor = C("soft");
  }
  people.forEach((p, i) => {
    if (i) w.addSpacer(small ? 5 : 6);
    personRow(w, p, small);
  });
  w.addSpacer();

  if (showHeart) {
    const t = w.addText(heart.type === "safe" ? `🏠 ${heart.name} got home safe` : `♥ ${heart.name} is thinking of you`);
    t.font = Font.boldSystemFont(11);
    t.textColor = heart.type === "safe" ? new Color("#4b7a3f") : C("accent");
    t.lineLimit = 1;
  }
  return w;
}

const data = await load();
const widget = build(data);
if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
