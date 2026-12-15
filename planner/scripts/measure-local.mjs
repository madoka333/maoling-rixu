// Run with Node.js from a source checkout. No application files or network.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createRixu, createStorage, emptyState, STORAGE_KEY, validateState, conflictPairs } from '../web/src/index.js';
import { previewLedgerBatch, validateLedger } from '../web/src/domain/ledger.js';
import * as objectives from '../web/src/domain/objectives.js';

const date = '2026-01-05', stamp = 1_700_000_000_000;
const make = (count, row) => Array.from({ length: count }, (_, i) => row(i));
const times = { createdAt: stamp, updatedAt: stamp };
function measure(label, run, check) {
  const samples = [];
  for (let i = 0; i < 18; i++) {
    const start = performance.now();
    const value = run(i);
    const elapsed = performance.now() - start;
    check(value, i);
    if (i >= 3) samples.push(elapsed);
  }
  samples.sort((a, b) => a - b);
  console.log(label, samples[7].toFixed(3), 'ms');
}

console.log('Node', process.versions.node, '· median of 15 after 3 warm-ups');
const transaction = i => ({
  id: 'le_' + i, title: 'Item ' + i, accountId: 'la_1', type: 'expense', amountCents: 500 + i,
  category: '学习', currency: 'CNY', date, time: '08:00', sourceKey: 'row-' + i, ...times
});
const ledger = validateLedger({
  accounts: [{ id: 'la_1', name: 'Sample', currency: 'CNY', ...times }],
  entries: make(2000, transaction)
});
const batch = make(50, i => transaction(i + 2000));
measure('ledger (2000 + 50, including validation)', () => previewLedgerBatch(validateLedger(ledger), batch),
  value => { assert.equal(value.valid, true); assert.equal(value.entries.length, 50); });

const goals = make(30, i => ({
  id: 'og_' + i, title: 'Goal ' + i, metric: 'count', status: 'active', ...times,
  children: make(4, j => ({ id: 'oc_' + i + '_' + j, title: 'Unit ' + j, target: 30, ...times }))
}));
const efforts = make(3000, i => ({
  id: 'oe_' + i, goalId: goals[i % 30].id, childId: goals[i % 30].children[Math.floor(i / 30) % 4].id,
  planId: 'pl_' + i, sourceId: 'pl_' + i, occurrenceDate: date, active: true, units: 1,
  metric: 'count', at: stamp + i, updatedAt: stamp + i, planTitle: 'Plan', goalTitle: 'Goal', childTitle: 'Unit'
}));
const data = objectives.validateObjectives({ primaryId: goals[0].id, goals, efforts });
measure('progress (30 goals, 3000 efforts)', () => {
  // Keep the same harness usable with the v2.2.2 sources.
  const progress = objectives.createProgressReader?.(data) ?? (g => objectives.objectiveProgress(data, g.id));
  return data.goals.map(progress);
}, cards => { assert.equal(cards.length, 30); assert.ok(cards.every(card => card.effective === 100)); });

function plan(i, start) {
  return { id: 'pl_' + i, title: 'Plan ' + i, date, start, durationMin: 45, status: 'todo', ...times };
}
const changed = new Set(['pl_3']);
for (const dense of [false, true]) {
  const rows = make(dense ? 180 : 80, i => plan(i, dense ? '08:00' : (8 + Math.floor(i / 10)).toString().padStart(2, '0') + ':00'));
  // Older builds ignore the third parameter and need the final filter.
  measure('conflicts (' + rows.length + ', 1 change)', () =>
    conflictPairs(rows, [date], changed).filter(pair => pair.some(id => changed.has(id))),
  pairs => assert.equal(pairs.length, dense ? 179 : 9));
}

const seed = emptyState();
seed.plans = make(2000, i => plan(i, '10:20'));
seed.memos = make(20, i => ({ id: 'me_' + i, body: 'Memo ' + i, pinned: false, ...times }));
let saved = JSON.stringify(validateState(seed));
const storage = createStorage(() => ({
  getItem: key => key === STORAGE_KEY ? saved : null,
  setItem: (key, value) => { assert.equal(key, STORAGE_KEY); saved = value; }
}), {});
const app = createRixu({ storage, host: {}, clock: () => stamp + 1 });
const first = app.store.getState();
measure('pin (2000 plans, 20 memos, simulated storage)', i => {
  app.memos.update('me_0', { pinned: i % 2 === 0 });
  return app.store.getState();
}, (state, i) => {
  assert.equal(state.memos[0].pinned, i % 2 === 0);
  assert.equal(JSON.parse(saved).memos[0].pinned, i % 2 === 0);
  assert.equal(state.plans.length, 2000);
});
console.log('Unchanged plan list reused:', first.plans === app.store.getState().plans);
assert.deepEqual(validateState(JSON.parse(saved)), app.store.getState());
app.dispose();
