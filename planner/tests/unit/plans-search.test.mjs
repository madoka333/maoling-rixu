import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlans } from '../../web/src/domain/plans.js';
import { groupPlans, startMs, endMs, localDate, addDays, isScheduled } from '../../web/src/core/date.js';

const plans = [
  { id: 'pl_a', title: '课程报告', note: 'Draft for English', status: 'todo' },
  { id: 'pl_b', title: 'ENGLISH 复习', note: '', status: 'done' },
  { id: 'pl_c', title: '<script>笔记', note: '课程', status: 'todo' }
];
test('plan search covers title and note, all statuses, whitespace and literal text', () => {
  assert.deepEqual(searchPlans(plans, ' english ').map(p => p.id), ['pl_a', 'pl_b']);
  assert.deepEqual(searchPlans(plans, '课程').map(p => p.id), ['pl_a', 'pl_c']);
  assert.deepEqual(searchPlans(plans, '<script>').map(p => p.id), ['pl_c']);
  assert.deepEqual(searchPlans(plans, 'not here'), []);
  assert.equal(searchPlans(plans, '   '), plans);
  assert.equal(plans[0].note, 'Draft for English');
});

// Preserve timestamp-based ordering rather than comparing clock strings:
// imported DST-gap times are normalized by Date in the current timezone.
function reference(plans, now) {
  const today = localDate(now), tomorrow = addDays(today, 1);
  const weekEnd = addDays(today, (7 - now.getDay()) % 7);
  const groups = { overdue: [], today: [], tomorrow: [], week: [], later: [], done: [] };
  for (const p of plans.filter(isScheduled).sort((a, b) => startMs(a) - startMs(b))) {
    const key = p.status === 'done' ? 'done' : endMs(p) <= +now ? 'overdue'
      : p.date <= today ? 'today' : p.date === tomorrow ? 'tomorrow' : p.date <= weekEnd ? 'week' : 'later';
    groups[key].push(p);
  }
  return groups;
}
test('cached date sort preserves all groups, stable ties, input and object identities', () => {
  const now = new Date(2026, 9, 28, 10);
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: 'pl_' + i,
    date: addDays('2026-10-20', (i * 43) % 30), start: ['23:45', '10:00', '02:30'][i % 3],
    durationMin: [30, 60, 120][i % 3], status: i % 4 ? 'todo' : 'done' }));
  rows.push({ id: 'pl_unscheduled', date: null, start: null, durationMin: null });
  const original = rows.slice();
  const actual = groupPlans(rows, now);
  assert.deepEqual(actual, reference(rows, now));
  assert.deepEqual(rows, original);
  for (const p of Object.values(actual).flat()) assert.equal(rows.find(row => row.id === p.id), p);
});
