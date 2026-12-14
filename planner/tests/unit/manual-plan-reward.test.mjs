import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, createStorage, STORAGE_KEY, emptyState, exportBackup, parseBackup, isDoneOn } from '../../web/src/index.js';
import { completionDraft, completionUnits, commitCompletion } from '../../web/src/domain/plan-checkoff.js';
import { rewardTotal, completionKey } from '../../web/src/domain/rewards.js';

function setup(raw = null) {
  const map = new Map(raw ? [[STORAGE_KEY, raw]] : []); let failure = '', now = +new Date('2026-11-10T10:00:00');
  const app = createRixu({ host: {}, clock: () => now, storage: createStorage(() => ({ getItem: k => map.get(k) ?? null, setItem(k, v) { if (k === failure) throw Error('full'); map.set(k, v); } })) });
  const state = () => app.store.getState(), life = () => state().life;
  const plan = fields => app.plans.create({ title: '任务', date: '2026-11-10', start: '10:00', durationMin: 20, ...fields });
  const wish = targetUnits => { app.rewards.enable(true); return app.rewards.save({ title: '心愿', targetUnits: targetUnits ?? 100000 }); };
  return { app, map, state, life, plan, wish, fail: key => { failure = key; }, time: date => { now = +new Date(date); } };
}
const grant = (f, p, units, rewardId, requestId, date = '2026-11-10') => f.app.plans.setDone(p, true, date, { units, rewardId, requestId });

test('manual plan confirmation saves completion and exact points atomically, and retries never duplicate', () => {
  const f = setup(), rw = f.wish(), p = f.plan(); f.fail(STORAGE_KEY);
  assert.throws(() => grant(f, p, 125, rw, 'one'), /保存/);
  assert.equal(f.state().plans[0].status, 'todo'); assert.equal(f.life().completions.length, 0);
  f.fail(''); grant(f, p, 125, rw, 'one'); grant(f, p, 999, rw, 'one'); grant(f, p, 500, rw, 'other');
  assert.equal(rewardTotal(f.life(), rw), 125); assert.equal(f.life().entries.length, 1);
  f.app.plans.setDone(p, false); assert.equal(rewardTotal(f.life(), rw), 0);
  assert.throws(() => grant(f, p, 125, rw, 'one'), /撤销/); assert.equal(f.state().plans[0].status, 'todo');
  grant(f, p, 250, rw, 'new'); assert.equal(rewardTotal(f.life(), rw), 250);
  assert.deepEqual(f.life().completions.map(c => c.units), [125, 250]);
});

test('zero confirmation works without a wish and under paused, achieved, claimed or disabled wishes; no backpay', () => {
  for (const status of ['missing', 'paused', 'achieved', 'claimed', 'disabled']) {
    const f = setup(), rw = status === 'missing' ? null : f.wish(100);
    if (status === 'paused') f.app.rewards.status(rw, 'paused');
    if (['achieved', 'claimed'].includes(status)) { const source = f.app.steps.save({ title: '已有奖励', pointsUnits: 100 }); f.app.steps.complete(source); }
    if (status === 'claimed') f.app.rewards.claim();
    if (status === 'disabled') f.app.rewards.enable(false);
    const p = f.plan(), before = structuredClone(f.life().entries);
    assert.throws(() => grant(f, p, 100, rw, 'positive'), /不可加分/);
    assert.equal(f.state().plans[0].status, 'todo');
    grant(f, p, 0, null, 'zero'); assert.equal(f.state().plans[0].status, 'done');
    assert.deepEqual(f.life().entries, before); assert.equal(f.life().completions.at(-1).units, 0);
    if (status === 'missing' || status === 'claimed') f.wish(10000);
    assert.deepEqual(f.life().entries, before);
  }
});

test('zero completion must also persist; a storage failure leaves plan pending', () => {
  const f = setup(), p = f.plan(); f.fail(STORAGE_KEY);
  assert.throws(() => grant(f, p, 0, null, 'zero'), /保存/); assert.equal(f.state().plans[0].status, 'todo');
  f.fail(''); grant(f, p, 0, null, 'zero'); assert.equal(f.life().completions.length, 1);
});

test('old plan policies and frozen time rules are retained but never consulted', () => {
  const f = setup(), rw = f.wish(), p = f.plan(), raw = structuredClone(f.state()); raw.schemaVersion = 4;
  const rule = { rewardId: rw, baseUnits: 99900, mode: 'window', start: '23:00', end: '23:59', early: null, anchorDate: null };
  raw.life.policies.push({ id: 'plan:' + p, kind: 'plan', sourceId: p, rule });
  raw.life.ruleSnapshots.push({ id: completionKey('plan', p, null), rule });
  const text = JSON.stringify(raw), g = setup(text);
  assert.throws(() => g.app.rewards.bind('plan', p, rule), /无需绑定/);
  grant(g, p, 125, rw, 'manual'); assert.equal(rewardTotal(g.life(), rw), 125);
  assert.deepEqual(g.life().policies, raw.life.policies); assert.deepEqual(g.life().ruleSnapshots, raw.life.ruleSnapshots);
  assert.equal(g.map.get(STORAGE_KEY + '.before-v5'), text);
});

test('legacy award reversal stays with its old wish; a new confirmation uses only the explicitly confirmed current wish', () => {
  const f = setup(), old = f.wish(700), p = f.plan(); grant(f, p, 700, old, 'legacy'); f.app.rewards.claim();
  const next = f.wish(10000), raw = structuredClone(f.state()), c = raw.life.completions[0], oldId = c.id;
  c.id = completionKey('plan', p, null); delete c.eventId; raw.life.entries[0].completionId = c.id; raw.schemaVersion = 4;
  const g = setup(JSON.stringify(raw)), original = structuredClone(g.life().entries[0]);
  g.app.plans.setDone(p, false); assert.equal(rewardTotal(g.life(), old), 0); assert.equal(rewardTotal(g.life(), next), 0);
  grant(g, p, 125, next, 'fresh'); assert.equal(rewardTotal(g.life(), old), 0); assert.equal(rewardTotal(g.life(), next), 125);
  assert.deepEqual(g.life().entries[0], original); assert.equal(g.life().completions[0].units, 700);
  assert.equal(g.life().rewards.find(r => r.id === old).status, 'claimed'); assert.notEqual(g.life().completions[1].id, oldId);
});

test('stale wish identity and malformed points cannot mark a plan completed', () => {
  const f = setup(), rw = f.wish(), p = f.plan();
  for (const units of [-1, 1.5, '100', NaN, 10_000_001]) assert.throws(() => grant(f, p, units, rw, 'invalid'), /积分/);
  assert.throws(() => grant(f, p, 100, 'rw_other', 'stale'), /已变化/);
  assert.throws(() => grant(f, p, 100, rw, 'bad:token'), /标识/);
  assert.equal(f.state().plans[0].status, 'todo'); assert.equal(f.life().entries.length, 0);
});

test('daily goal and execution share one manual award; detached execution retains its original day', () => {
  const f = setup(), rw = f.wish(), goal = f.plan({ date: null, start: null, durationMin: null, dailyMin: 20 });
  const child = f.plan({ sourceGoalId: goal, goalDurationMin: 20 });
  grant(f, goal, 125, rw, 'parent'); grant(f, child, 900, rw, 'child'); assert.equal(rewardTotal(f.life(), rw), 125);
  f.app.plans.remove(goal); f.time('2026-11-11T12:00:00'); f.app.plans.setDone(child, false);
  assert.equal(rewardTotal(f.life(), rw), 0);
  grant(f, child, 250, rw, 'detached', '2026-11-11'); assert.equal(f.life().completions.at(-1).date, '2026-11-10');
  assert.equal(rewardTotal(f.life(), rw), 250);
});

test('recurring days are independent, and crossing midnight does not move a pending confirmation', () => {
  const f = setup(), rw = f.wish(), p = f.plan({ repeat: 'daily' });
  f.time('2026-11-11T00:01:00'); grant(f, p, 125, rw, 'yesterday', '2026-11-10'); grant(f, p, 250, rw, 'today', '2026-11-11');
  assert.equal(isDoneOn(f.state().plans[0], '2026-11-10'), true); assert.equal(isDoneOn(f.state().plans[0], '2026-11-11'), true);
  f.app.plans.setDone(p, false, '2026-11-10'); assert.equal(rewardTotal(f.life(), rw), 250);
});

test('new receipt backups reject forged identity and multiple active awards; v5 backup failure preserves v4 bytes', () => {
  const f = setup(), rw = f.wish(), p = f.plan(); grant(f, p, 125, rw, 'receipt');
  const text = exportBackup(f.state()); assert.deepEqual(parseBackup(text).life, f.life());
  const bad = JSON.parse(text); bad.life.completions[0].eventId = 'different'; assert.throws(() => parseBackup(JSON.stringify(bad)), /身份/);
  const duplicate = JSON.parse(text), c = duplicate.life.completions[0]; duplicate.life.completions.push({ ...c, id: completionKey('plan', p, null) + ':duplicate', eventId: 'duplicate', units: 0, rule: null });
  assert.throws(() => parseBackup(JSON.stringify(duplicate)), /重复结算/);
  const raw = emptyState(); raw.schemaVersion = 4; const old = JSON.stringify(raw), g = setup(old); g.fail(STORAGE_KEY + '.before-v5');
  assert.throws(() => g.app.rewards.enable(true), /保存/); assert.equal(g.map.get(STORAGE_KEY), old);
});

test('quick checkoff is atomic on persistence failure and retry never duplicates a receipt', () => {
  const f = setup(); f.plan();
  const draft = completionDraft(f.state(), f.state().plans[0], undefined, '2026-11-10');
  assert.equal(draft.needsConfirmation, false);
  f.fail(STORAGE_KEY);
  assert.throws(() => commitCompletion(f.app, draft), /保存/);
  assert.equal(f.state().plans[0].status, 'todo');
  f.fail('');
  const result = commitCompletion(f.app, draft);
  commitCompletion(f.app, draft);
  assert.equal(f.life().completions.length, 1);
  assert.equal(f.life().entries.length, 0);
  f.fail(STORAGE_KEY);
  assert.throws(result.undo, /保存/);
  assert.equal(f.state().plans[0].status, 'done');
  f.fail('');
  result.undo();
  assert.equal(f.state().plans[0].status, 'todo');
});

test('a stale undo cannot retract a later round even when timestamps are equal', () => {
  const f = setup(); f.plan();
  const complete = () => commitCompletion(f.app, completionDraft(f.state(), f.state().plans[0], undefined, '2026-11-10'));
  const first = complete();
  first.undo();
  const second = complete();
  assert.throws(first.undo, /变化/);
  assert.equal(f.state().plans[0].status, 'done');
  assert.deepEqual(f.life().completions.map(c => c.active), [false, true]);
  second.undo();
  assert.equal(f.state().plans[0].status, 'todo');
});

test('future plans, reward entry and recurring dates retain their own confirmation rules', () => {
  const f = setup(); f.plan({ date: '2026-11-11' });
  const draft = () => completionDraft(f.state(), f.state().plans[0], '2026-11-10', '2026-11-10');
  assert.equal(draft().future, true);
  assert.equal(draft().date, '2026-11-11');
  assert.equal(draft().needsConfirmation, true);
  f.app.plans.update(f.state().plans[0].id, { date: '2026-11-01', repeat: 'daily' });
  assert.equal(draft().date, '2026-11-10');
  assert.equal(draft().needsConfirmation, false);
  const rewardId = f.wish();
  assert.equal(draft().rewardId, rewardId);
  assert.equal(draft().needsConfirmation, true);
  const result = commitCompletion(f.app, draft(), completionUnits(' 2.05 '));
  assert.equal(result.units, 205);
  assert.equal(rewardTotal(f.life(), rewardId), 205);
  result.undo();
  assert.equal(rewardTotal(f.life(), rewardId), 0);
  for (const invalid of ['-1', '1.009', '1e3', '100000.01', '']) assert.throws(() => completionUnits(invalid));
});
