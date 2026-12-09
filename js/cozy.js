// Pure helpers for the circle features: daily question, streak, countdowns.
// No DOM or Firebase here, so they can be tested on their own.

export const QUESTIONS = [
  'What made you smile today?',
  'What’s one small thing that would make tomorrow easier?',
  'What song is stuck in your head right now?',
  'What are you looking forward to this week?',
  'Which comfort food would you want right now?',
  'If you could teleport anywhere for an hour, where would you go?',
  'What’s something you learned recently?',
  'Who are you grateful for today, and why?',
  'What did you need more of today?',
  'If your mood were weather, what would it be?',
  'What’s one thing you’d like help with this week?',
  'What’s a memory with someone here that still makes you laugh?',
  'If today had a title, what would it be?',
  'What’s something you’d like to do together soon?',
  'What’s a small win from today?',
  'What drained you today, and what recharged you?',
  'What’s the best thing you ate this week?',
  'What are you reading, watching or listening to?',
  'What would a perfect lazy Sunday look like?',
  'What’s one thing you want to stop worrying about?',
  'What’s something kind someone did for you lately?',
  'What’s a skill you’d love to learn?',
  'Morning person or night owl today?',
  'What’s a place that feels like home to you?',
  'What’s something you’re proud of this month?',
  'What would you tell yourself from a year ago?',
  'Which smell instantly makes you feel cozy?',
  'What’s a tiny habit you’d like to start?',
  'What’s on your mind right now?',
  'What’s your ideal rainy day?',
  'What’s something you’ve been putting off?',
  'Who would you like to catch up with soon?',
  'What made you feel cared for recently?',
  'What’s the next adventure you’d like to plan?',
  'What does rest look like for you right now?',
  'What’s a question you wish people asked you more often?',
  'What’s your favourite word at the moment?',
  'Describe today in three words.',
  'What’s one boundary you’d like help keeping?',
  'What’s a compliment you’d like to give someone here?',
];

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shiftDay(key, delta) {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + delta));
}

/** Same question for everyone in a circle on a given day; different circles get different ones. */
export function questionFor(groupId, day) {
  let h = 2166136261;
  for (const ch of `${groupId}|${day}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return QUESTIONS[(h >>> 0) % QUESTIONS.length];
}

/**
 * Days in a row on which every current member checked in.
 * Today only counts once everyone has; until then the streak runs to yesterday.
 * Returns { streak, todayDone: [uids], todayComplete }.
 */
export function streakInfo(days, members, today = dayKey()) {
  const everyone = (day) => members.length > 0 && members.every((m) => days[day]?.[m]);
  const todayDone = members.filter((m) => days[today]?.[m]);
  const todayComplete = everyone(today);
  let streak = 0;
  let cursor = todayComplete ? today : shiftDay(today, -1);
  while (everyone(cursor)) {
    streak++;
    cursor = shiftDay(cursor, -1);
  }
  return { streak, todayDone, todayComplete };
}

/** Next occurrence (local midnight, ms) of a countdown; yearly ones roll over. Null if it's past. */
export function nextOccurrence(dateMs, yearly, now = Date.now()) {
  const d = new Date(dateMs);
  const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
  let target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (yearly) {
    target = new Date(startOfToday.getFullYear(), d.getMonth(), d.getDate());
    if (target < startOfToday) target = new Date(startOfToday.getFullYear() + 1, d.getMonth(), d.getDate());
  }
  return target < startOfToday ? null : target.getTime();
}

/** Whole calendar days from today to a date (0 = today). */
export function daysUntil(targetMs, now = Date.now()) {
  const a = new Date(now); a.setHours(0, 0, 0, 0);
  const b = new Date(targetMs); b.setHours(0, 0, 0, 0);
  return Math.round((b - a) / 864e5);
}

export function daysLabel(n) {
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  return `in ${n} days`;
}

/** Upcoming countdowns, soonest first. Past one-off dates drop out. */
export function upcoming(countdowns, now = Date.now()) {
  return countdowns
    .map((c) => ({ ...c, next: nextOccurrence(c.date, c.yearly, now) }))
    .filter((c) => c.next !== null)
    .sort((a, b) => a.next - b.next)
    .map((c) => ({ ...c, days: daysUntil(c.next, now) }));
}

/** Whole days between a start date and today, counting the start day as day 1. */
export function daysTogether(sinceMs, now = Date.now()) {
  return Math.max(1, -daysUntil(sinceMs, now) + 1);
}
