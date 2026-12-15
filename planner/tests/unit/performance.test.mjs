import test from 'node:test';
import assert from 'node:assert/strict';
import { findManualPlanConflicts } from '../../web/src/domain/plan-conflicts.js';
import { conflictPairs, addDays } from '../../web/src/core/date.js';

// Compare against the all-pairs oracle, including midnight boundaries and
// weekly/daily occurrences. The UI path must return the same affected IDs.
test('draft-only conflict detection agrees with all-pairs oracle', () => {
  const date = '2026-10-20';
  const dates = Array.from({ length: 25 }, (_, i) => addDays(date, i - 2));
  let seed = 42;
  const rand = n => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; };
  const start = () => String(rand(24)).padStart(2, '0') + ':' + String(rand(12) * 5).padStart(2, '0');
  const row = id => ({ id, title: id, date: addDays(date, rand(7)), start: start(),
    durationMin: 5 + rand(96) * 5, status: 'todo', repeat: ['none', 'daily', 'weekly'][rand(3)],
    repeatDays: [1, 3, 5], repeatEndDate: addDays(date, 20) });
  for (let run = 0; run < 40; run++) {
    const plans = Array.from({ length: 25 }, (_, i) => row('pl_' + i));
    const draft = row('draft-plan');
    const expected = new Set(conflictPairs([...plans, draft], dates)
      .filter(pair => pair.includes('draft-plan')).map(pair => pair.find(id => id !== 'draft-plan')));
    const actual = new Set(findManualPlanConflicts(draft, plans).conflicts.map(p => p.id));
    assert.deepEqual(actual, expected, 'case ' + run);
  }
});

test('dense unrelated overlaps do not produce spurious draft conflicts', () => {
  const plans = Array.from({ length: 2000 }, (_, i) => ({ id: 'pl_' + i, title: 'same time',
    date: '2026-10-20', start: '08:00', durationMin: 60, status: 'todo' }));
  const result = findManualPlanConflicts({ date: '2026-10-20', start: '09:00', durationMin: 30 }, plans);
  assert.equal(result.status, 'none');
  const overlap = findManualPlanConflicts({ date: '2026-10-20', start: '08:30', durationMin: 30 }, plans);
  assert.equal(overlap.conflicts.length, 2000);
});

test('changed conflicts match the filtered full list in order across repeats and midnight', () => {
  const dates = ['2026-10-20', '2026-10-21'];
  const row = (id, start, extra) => ({ id, start, date: dates[0], status: 'todo', durationMin: 30, ...extra });
  const plans = [
    row('overnight', '23:50', { date: '2026-10-19' }), row('early', '00:00'),
    row('touch', '00:20'), row('daily', '08:00', { repeat: 'daily' }),
    row('course_1', '08:00'), row('repeated', '08:10', { repeat: 'daily' }),
    row('inactive', '08:00', { status: 'done' }), row('later', '08:10', { date: dates[1] })
  ];
  const all = conflictPairs(plans, dates);
  assert.deepEqual(all, [['overnight', 'early'], ['early', 'touch'], ['daily', 'course_1'],
    ['daily', 'repeated'], ['course_1', 'repeated'], ['daily', 'later'], ['repeated', 'later']]);
  for (const ids of [[], ['missing'], ['daily'], ['early', 'repeated'], ['course_1', 'overnight'], plans.map(p => p.id)]) {
    const changed = new Set(ids);
    assert.deepEqual(conflictPairs(plans, dates, changed), all.filter(pair => pair.some(id => changed.has(id))));
  }
});

test('dense simultaneous plans only emit pairs touching the selected plan', () => {
  const date = '2026-10-20';
  const plans = Array.from({ length: 2000 }, (_, i) => ({ id: 'pl_' + i, date, start: '08:00', durationMin: 45, status: 'todo' }));
  const pairs = conflictPairs(plans, [date], new Set(['pl_1000']));
  assert.equal(pairs.length, 1999);
  assert.deepEqual(pairs[0], ['pl_0', 'pl_1000']);
  assert.deepEqual(pairs.at(-1), ['pl_1000', 'pl_1999']);
});

test('distinct restored IDs containing separators do not collapse into one conflict', () => {
  const date = '2026-10-20';
  const plans = ['pl_a', 'pl_b|pl_c', 'pl_a|pl_b', 'pl_c'].map((id, i) => ({
    id, date, start: i < 2 ? '08:00' : '12:00', durationMin: 10, status: 'todo'
  }));
  assert.deepEqual(conflictPairs(plans, [date]), [['pl_a', 'pl_b|pl_c'], ['pl_a|pl_b', 'pl_c']]);
});
