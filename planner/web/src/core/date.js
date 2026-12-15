import { tr } from '../i18n/index.js';
import { assert } from './errors.js';
const pad = n => String(n).padStart(2, '0');
export function localDate(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
export function validDate(date) {
  if (typeof date !== 'string' || date.length !== 10) return false;
  if (date[4] !== '-' || date[7] !== '-') return false;
  if (!/^\d{8}$/.test(date.slice(0, 4) + date.slice(5, 7) + date.slice(8))) return false;
  const [y, m, d] = date.split('-').map(Number);
  if (y < 1000 || y > 9999) return false;
  const v = new Date(y, m - 1, d, 12);
  return v.getFullYear() === y && v.getMonth() === m - 1 && v.getDate() === d;
}
export const validTime = t => typeof t === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
export function startMs(plan) {
  assert(validDate(plan.date) && validTime(plan.start), tr('日期或时间无效'));
  const [y, m, d] = plan.date.split('-').map(Number);
  const [h, min] = plan.start.split(':').map(Number);
  // Stored plans may come from another timezone. A local DST gap must not make
  // the whole database unreadable; Date normalizes the missing hour instead.
  return +new Date(y, m - 1, d, h, min);
}
export const isScheduled = plan => Boolean(plan && validDate(plan.date) && validTime(plan.start)
  && Number.isInteger(plan.durationMin) && plan.durationMin >= 5);
export const endMs = p => startMs(p) + p.durationMin * 60000;
export function addDays(date, n) {
  assert(validDate(date), tr('日期无效'));
  const [y, m, d] = date.split('-').map(Number);
  return localDate(new Date(y, m - 1, d + n, 12));
}
export function nextSlot(now = new Date()) {
  const d = new Date(now);
  d.setSeconds(0, 0);
  d.setMinutes(Math.floor(d.getMinutes() / 30) * 30 + 30);
  return { date: localDate(d), start: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
function visitConflicts(plans, selected, visit) {
  const rows = [];
  for (const p of plans) {
    if (p.status !== 'todo' || !isScheduled(p)) continue;
    const start = startMs(p);
    rows.push({ id: p.id, start, end: start + p.durationMin * 60000 });
  }
  rows.sort((a, b) => a.start - b.start);

  // An unchanged left endpoint only needs later changed rows. Jump over
  // unrelated pairs without changing chronological order or equal-time ties.
  const n = rows.length, next = selected && new Int32Array(n + 1);
  if (next) {
    next[n] = n;
    for (let i = n - 1; i >= 0; i--) next[i] = selected.has(rows[i].id) ? i : next[i + 1];
  }
  for (let i = 0; i < n; i++) {
    const left = rows[i], all = !next || next[i] === i;
    for (let j = all ? i + 1 : next[i + 1]; j < n && rows[j].start < left.end; j = all ? j + 1 : next[j + 1]) {
      visit(left.id, rows[j].id);
    }
  }
}

export function conflicts(plans) {
  const pairs = [];
  visitConflicts(plans, null, (a, b) => pairs.push([a, b]));
  return pairs;
}
export function expandOccurrences(plans, dates) {
  const days = new Set();
  for (const d of dates) {
    if (!validDate(d)) continue;
    days.add(d);
    days.add(addDays(d, -1));
    days.add(addDays(d, 1));
  }
  const out = [];
  for (const p of plans) {
    if (p.status !== 'todo' || !isScheduled(p)) continue;
    if ((p.repeat ?? 'none') === 'none') {
      if (days.has(p.date)) out.push(p);
      continue;
    }
    for (const date of days) if (occursOn(p, date)) out.push({ ...p, date });
  }
  return out;
}

export function conflictPairs(plans, dates, selected = null) {
  if (selected?.size === 0) return [];
  const seen = new Map(), pairs = [];
  visitConflicts(expandOccurrences(plans, dates), selected, (a, b) => {
    // Keep both IDs intact, including separators in restored IDs.
    const first = a < b ? a : b, second = a < b ? b : a;
    if (!seen.has(first)) seen.set(first, new Set());
    const partners = seen.get(first);
    if (partners.has(second)) return;
    partners.add(second);
    pairs.push([a, b]);
  });
  return pairs;
}

export function groupPlans(plans, now = new Date()) {
  const today = localDate(now), tomorrow = addDays(today, 1);
  const weekEnd = addDays(today, (7 - now.getDay()) % 7);
  const groups = { overdue: [], today: [], tomorrow: [], week: [], later: [], done: [] };
  const timed = plans.filter(isScheduled).map(p => ({ p, start: startMs(p) }));
  timed.sort((a, b) => a.start - b.start);
  for (const { p, start } of timed) {
    const key = p.status === 'done' ? 'done' : start + p.durationMin * 60000 <= +now ? 'overdue'
      : p.date <= today ? 'today' : p.date === tomorrow ? 'tomorrow' : p.date <= weekEnd ? 'week' : 'later';
    groups[key].push(p);
  }
  return groups;
}

export function weekdayIndex(date) {
  if (!validDate(date)) return -1;
  const [y, m, day] = date.split('-').map(Number);
  return new Date(y, m - 1, day, 12).getDay();
}

export function occursOn(plan, date) {
  if (!plan || !validDate(plan.date) || !validDate(date) || date < plan.date) return false;
  const repeat = plan.repeat ?? 'none';
  if (repeat === 'none') return date === plan.date;
  if (plan.repeatEndDate && date > plan.repeatEndDate) return false;
  if (repeat === 'daily') return true;
  if (repeat === 'weekly') return Array.isArray(plan.repeatDays) && plan.repeatDays.includes(weekdayIndex(date));
  return false;
}

export function nextOccurrence(plan, fromDate) {
  if (!plan || !validDate(plan.date) || !validDate(fromDate)) return null;
  const repeat = plan.repeat ?? 'none';
  if (repeat === 'none') return plan.date >= fromDate ? plan.date : null;
  const base = plan.date > fromDate ? plan.date : fromDate;
  if (plan.repeatEndDate && base > plan.repeatEndDate) return null;
  if (repeat === 'daily') return base;
  if (repeat !== 'weekly' || !Array.isArray(plan.repeatDays) || !plan.repeatDays.length) return null;
  for (let i = 0; i < 7; i++) {
    const date = addDays(base, i);
    if (plan.repeatEndDate && date > plan.repeatEndDate) return null;
    if (occursOn(plan, date)) return date;
  }
  return null;
}

export function isDoneOn(plan, date) {
  if (!plan) return false;
  if ((plan.repeat ?? 'none') !== 'none' && Array.isArray(plan.occurrenceDoneDates)) return plan.occurrenceDoneDates.includes(date);
  if (plan.dailyMin != null && Array.isArray(plan.dailyDoneDates)) return plan.dailyDoneDates.includes(date);
  return plan.dailyMin != null || (plan.repeat ?? 'none') !== 'none' ? plan.lastDoneDate === date : plan.status === 'done';
}

export function isSeriesActive(plan, date = localDate()) {
  return Boolean(plan && (plan.repeat ?? 'none') !== 'none' && nextOccurrence(plan, date) !== null);
}
