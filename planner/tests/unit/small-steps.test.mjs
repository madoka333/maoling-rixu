import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, createStorage, emptyState, STORAGE_KEY, exportBackup, parseBackup } from '../../web/src/index.js';
import { currentReward, rewardTotal } from '../../web/src/domain/rewards.js';
import { stepToday } from '../../web/src/domain/small-steps.js';
import { routineCompletionIssue } from '../../web/src/domain/routines.js';
import { rewardStats } from '../../web/src/domain/reward-stats.js';

function fixture(raw = null) {
  let now = +new Date('2026-11-09T10:00:00'), failKey = '';
  const map = new Map(raw ? [[STORAGE_KEY, raw]] : []);
  const storage = createStorage(() => ({ getItem: k => map.get(k) ?? null, setItem(k, v) { if (k === failKey) throw Error('disk full'); map.set(k, v); } }));
  const app = createRixu({ storage, host: {}, clock: () => now });
  const life = () => app.store.getState().life;
  return { app, map, life, fail: k => { failKey = k; }, time: t => { now = +new Date(t); }, now: () => new Date(now) };
}
function ready(target = 100000) {
  const f = fixture(); f.app.rewards.enable(true); f.rewardId = f.app.rewards.save({ title: '旅行', targetUnits: target });
  f.step = f.app.steps.save({ title: '背一个单词', pointsUnits: 100 }); return f;
}
function legacy() {
  const s = emptyState(); s.schemaVersion = 3; delete s.life.modelVersion;
  s.life.enabled = true; s.life.primaryRewardId = 'rw_a';
  const wish = (id, status, targetUnits) => ({ id, title: id, status, targetUnits, kind: 'buy', note: '', currency: 'CNY', amount: null, createdAt: 1 });
  s.life.rewards = [wish('rw_a', 'active', 10000), wish('rw_b', 'paused', 20000), { ...wish('rw_c', 'claimed', 1000), claimedAt: 2 }, wish('rw_d', 'archived', 3000)];
  for (const [index, rid, units] of [[1, 'rw_a', 1000], [2, 'rw_b', 500], [3, 'rw_c', 1000], [4, 'rw_d', 400]]) {
    const id = `plan:pl_${index}:once`, rule = { rewardId: rid, baseUnits: units, mode: 'none', start: null, end: null, early: null, anchorDate: null };
    s.life.completions.push({ id, kind: 'plan', sourceId: `pl_${index}`, date: null, title: `项目${index}`, active: true, rule, units, recordedAt: 10 });
    s.life.entries.push({ id: `re_${index}`, completionId: id, rewardId: rid, units, at: 10 });
  }
  return s;
}

test('v3 unredeemed wishes merge into current without rewriting ledger; redeemed history remains separate', () => {
  const old = legacy(), raw = JSON.stringify(old), f = fixture(raw);
  assert.equal(f.life().modelVersion, 2); assert.equal(rewardTotal(f.life(), 'rw_a'), 1900);
  assert.equal(rewardTotal(f.life(), 'rw_c'), 1000); assert.equal(f.life().rewards.find(r => r.id === 'rw_b').mergedInto, 'rw_a');
  assert.equal(f.life().rewards.find(r => r.id === 'rw_d').mergedInto, 'rw_a');
  assert.deepEqual(f.life().entries, old.life.entries); assert.deepEqual(f.life().completions, old.life.completions);
  f.app.rewards.save({ title: '换成耳机', targetUnits: 30000 });
  assert.equal(currentReward(f.life()).id, 'rw_a'); assert.equal(rewardTotal(f.life(), 'rw_a'), 1900);
  assert.equal(f.map.get(STORAGE_KEY + '.before-v4'), raw);
  assert.equal(JSON.parse(f.map.get(STORAGE_KEY)).schemaVersion, 6);
  const all = rewardStats(f.life(), { rewardId: 'all' }); assert.equal(all.earned, 2900); assert.equal(all.targetUnits, 31000);
  assert.equal(rewardStats(f.life()).rows.reduce((n, r) => n + r.units, 0), 1900);
});

test('v4 migration backup failure never overwrites v3 storage', () => {
  const raw = JSON.stringify(legacy()), f = fixture(raw); f.fail(STORAGE_KEY + '.before-v4');
  assert.throws(() => f.app.rewards.save({ title: '修改', targetUnits: 50000 }), /保存/);
  assert.equal(f.map.get(STORAGE_KEY), raw); assert.equal(currentReward(f.life()).title, 'rw_a');
  f.fail(''); f.app.rewards.save({ title: '修改', targetUnits: 50000 }); assert.equal(f.map.get(STORAGE_KEY + '.before-v4'), raw);
});

test('small steps grant per completion, deduplicate request IDs and exactly reverse the latest selected action', () => {
  const f = ready();
  f.app.steps.complete(f.step, { requestId: 'once' }); f.app.steps.complete(f.step, { requestId: 'once' });
  f.app.steps.complete(f.step, { requestId: 'twice' });
  assert.equal(stepToday(f.life(), f.step, f.now()).count, 2); assert.equal(rewardTotal(f.life(), f.rewardId), 200);
  f.app.steps.undoLast(f.step); assert.equal(stepToday(f.life(), f.step, f.now()).count, 1); assert.equal(rewardTotal(f.life(), f.rewardId), 100);
  f.app.steps.complete(f.step, { requestId: 'twice' }); assert.equal(rewardTotal(f.life(), f.rewardId), 100, 'an undone request receipt must not be replayed');
  f.app.steps.undoLast(f.step); assert.throws(() => f.app.steps.undoLast(f.step), /没有可以撤销/);
});

test('daily limits count actual saved completions, undo frees a slot, and local midnight resets the limit', () => {
  const f = ready(); f.app.steps.save({ title: '读一页', pointsUnits: 125, dailyLimit: 2 }, f.step);
  f.app.steps.complete(f.step); f.app.steps.complete(f.step); assert.throws(() => f.app.steps.complete(f.step), /上限/);
  f.app.steps.undoLast(f.step); f.app.steps.complete(f.step); assert.equal(stepToday(f.life(), f.step, f.now()).units, 250);
  f.time('2026-11-10T00:00:01'); assert.equal(stepToday(f.life(), f.step, f.now()).count, 0); f.app.steps.complete(f.step);
  assert.equal(rewardTotal(f.life(), f.rewardId), 375);
});

test('failed tap/reversal is atomic and failed request can be retried once', () => {
  const f = ready(); f.fail(STORAGE_KEY); assert.throws(() => f.app.steps.complete(f.step, { requestId: 'retry' }), /保存/);
  assert.equal(f.life().completions.length, 0); f.fail(''); f.app.steps.complete(f.step, { requestId: 'retry' });
  f.fail(STORAGE_KEY); assert.throws(() => f.app.steps.undoLast(f.step), /保存/); assert.equal(rewardTotal(f.life(), f.rewardId), 100);
  f.fail(''); f.app.steps.undoLast(f.step); assert.equal(rewardTotal(f.life(), f.rewardId), 0);
});

test('threshold grant and achievement are one durable write, overshoot is retained, further taps are blocked', () => {
  const f = ready(150); f.app.steps.complete(f.step, { requestId: 'one' });
  f.fail(STORAGE_KEY); assert.throws(() => f.app.steps.complete(f.step, { requestId: 'two' }), /保存/);
  assert.equal(currentReward(f.life()).status, 'active'); assert.equal(rewardTotal(f.life(), f.rewardId), 100);
  f.fail(''); f.app.steps.complete(f.step, { requestId: 'two' }); assert.equal(currentReward(f.life()).status, 'achieved');
  assert.equal(rewardTotal(f.life(), f.rewardId), 200); assert.throws(() => f.app.steps.complete(f.step), /已达成/);
  f.app.rewards.acknowledge(); assert.ok(currentReward(f.life()).celebratedAt);
  f.app.steps.undoLast(f.step); assert.equal(currentReward(f.life()).status, 'active'); assert.equal(currentReward(f.life()).celebratedAt, undefined);
});

test('ordinary wish edits retain balance; a higher target reopens accumulation', () => {
  const f = ready(100); f.app.steps.complete(f.step); assert.equal(currentReward(f.life()).status, 'achieved');
  const same = f.app.rewards.save({ title: '更大的旅行', targetUnits: 300 }); assert.equal(same, f.rewardId);
  assert.equal(rewardTotal(f.life(), same), 100); assert.equal(currentReward(f.life()).status, 'active'); assert.equal(f.life().rewards.length, 1);
});

test('claim retains immutable history; the next wish begins at zero and manual awards do not move old facts', () => {
  const f = ready(100), p = f.app.plans.create({ title: '每日练习', date: '2026-11-09', start: '10:00', durationMin: 10, repeat: 'daily' });
  f.app.plans.setDone(p, true, '2026-11-09', { units: 100, rewardId: f.rewardId, requestId: 'first' });
  f.app.rewards.claim(); const next = f.app.rewards.save({ title: '下一本书', targetUnits: 10000 });
  assert.notEqual(next, f.rewardId); assert.equal(rewardTotal(f.life(), next), 0);
  assert.throws(() => f.app.rewards.save({ title: '不能改历史', targetUnits: 300 }, f.rewardId), /已实现/);
  f.time('2026-11-10T10:00:00'); f.app.plans.setDone(p, true, '2026-11-10', { units: 100, rewardId: next, requestId: 'second' }); assert.equal(rewardTotal(f.life(), next), 100);
  f.app.plans.setDone(p, false, '2026-11-09'); assert.equal(rewardTotal(f.life(), f.rewardId), 0); assert.equal(rewardTotal(f.life(), next), 100);
  assert.equal(f.life().rewards.find(r => r.id === f.rewardId).status, 'claimed');
});

test('redoing an old task without an explicit award never restores old points to a new wish', () => {
  const f = ready(100), p = f.app.plans.create({ title: '旧任务', date: '2026-11-09', start: '10:00', durationMin: 10 });
  f.app.plans.setDone(p, true, '2026-11-09', { units: 100, rewardId: f.rewardId, requestId: 'old' });
  f.app.rewards.claim(); const next = f.app.rewards.save({ title: '新心愿', targetUnits: 10000 });
  f.app.plans.setDone(p, false); f.fail(STORAGE_KEY);
  assert.throws(() => f.app.plans.setDone(p, true), /保存/);
  assert.equal(rewardTotal(f.life(), f.rewardId), 0); assert.equal(rewardTotal(f.life(), next), 0);
  f.fail(''); f.app.plans.setDone(p, true); f.app.plans.setDone(p, true);
  assert.equal(rewardTotal(f.life(), f.rewardId), 0); assert.equal(rewardTotal(f.life(), next), 0);
  assert.equal(f.life().rewards.find(r => r.id === f.rewardId).status, 'claimed');
  const report = rewardStats(f.life(), { rewardId: f.rewardId }); assert.equal(report.rows[0].units, 0);
});

test('source statistics use net ledger, stable source IDs, kind grouping and reversal-day filtering', () => {
  const f = ready(); f.app.steps.complete(f.step); f.app.steps.complete(f.step);
  const rt = f.app.routines.save({ title: '护肤', anchor: '2026-11-09', items: [{ title: '洁面', pointsUnits: 150 }] });
  const item = f.life().routines[0].items[0].id; f.app.routines.complete(rt, '2026-11-09', item);
  let stats = rewardStats(f.life(), { now: f.now() }); assert.deepEqual(stats.rows.map(r => r.units), [200, 150]);
  assert.equal(rewardStats(f.life(), { group: 'kind', now: f.now() }).rows[0].title, '小步');
  f.time('2026-11-10T10:00:00'); f.app.routines.complete(rt, '2026-11-09', item, 'todo');
  stats = rewardStats(f.life(), { range: 'today', now: f.now() }); assert.equal(stats.earned, 200); assert.equal(stats.rows[0].units, -150);
  assert.equal(stats.rows[0].entries[0].kind, 'routine'); assert.equal(stats.rows[0].entries[0].title, '洁面');
});

test('direct per-item rewards update uncompleted current steps but never revalue completed history', () => {
  const f = ready(); const rt = f.app.routines.save({ title: '日常', anchor: '2026-11-09', items: [{ title: '洁面', pointsUnits: 0 }, { title: '护肤', pointsUnits: 200 }] });
  f.app.routines.materialize(); let items = f.life().routines[0].items;
  f.app.routines.save({ title: '日常', anchor: '2026-11-09', items: [{ ...items[0], pointsUnits: 125 }, items[1]] }, rt);
  f.app.routines.complete(rt, '2026-11-09', items[0].id); assert.equal(rewardTotal(f.life(), f.rewardId), 125);
  items = f.life().routines[0].items; f.app.routines.save({ title: '日常', anchor: '2026-11-09', items: [{ ...items[0], pointsUnits: 900 }, items[1]] }, rt);
  assert.equal(rewardTotal(f.life(), f.rewardId), 125); f.app.routines.complete(rt, '2026-11-09', items[0].id, 'todo');
  assert.equal(rewardTotal(f.life(), f.rewardId), 0); f.app.routines.complete(rt, '2026-11-09', items[0].id); assert.equal(rewardTotal(f.life(), f.rewardId), 125);
});

test('backup round trip includes steps, requests, merged history and rejects forged step ledger', () => {
  const f = ready(); f.app.steps.complete(f.step); f.app.steps.haptics(false);
  const backup = exportBackup(f.app.store.getState()), restored = parseBackup(backup); assert.deepEqual(restored.life, f.life());
  restored.life.entries[0].units += 1; assert.throws(() => parseBackup(JSON.stringify(restored)), /不一致/);
  const raw = JSON.parse(backup); raw.life.completions[0].eventId = 'different'; assert.throws(() => parseBackup(JSON.stringify(raw)), /身份/);
});


test('daily rewarded items block without an active wish; zero-point items still record without backpay', () => {
  for (const status of ['missing', 'paused', 'achieved', 'claimed']) {
    const f = status === 'missing' ? fixture() : ready(100);
    f.app.rewards.enable(true);
    const rt = f.app.routines.save({ title: '旧自查名称不改写', anchor: '2026-11-09', items: [{ title: '奖励项', pointsUnits: 700 }, { title: '零分项', pointsUnits: 0 }] });
    f.app.routines.materialize();
    if (status === 'paused') f.app.rewards.status(f.rewardId, 'paused');
    if (['achieved', 'claimed'].includes(status)) f.app.steps.complete(f.step);
    if (status === 'claimed') f.app.rewards.claim();
    const [paid, free] = f.life().occurrences[0].items, before = structuredClone(f.life());
    assert.ok(routineCompletionIssue(f.life(), paid, '2026-11-09'));
    assert.throws(() => f.app.routines.complete(rt, '2026-11-09', paid.id), /心愿/);
    assert.deepEqual(f.life(), before, status + ': blocked completion must not persist any fact');
    assert.equal(routineCompletionIssue(f.life(), free, '2026-11-09'), null);
    f.app.routines.complete(rt, '2026-11-09', free.id);
    assert.equal(f.life().occurrences[0].items[1].status, 'done');
    assert.equal(f.life().completions.find(c => c.sourceId === free.id).units, 0);
    if (status === 'paused') f.app.rewards.status(f.rewardId, 'active');
    else if (status === 'achieved') f.app.rewards.save({ title: '提高目标', targetUnits: 10000 });
    else f.app.rewards.save({ title: '新的当前心愿', targetUnits: 10000 });
    assert.equal(f.life().completions.find(c => c.sourceId === free.id).units, 0, 'a new wish must not backpay a zero-point record');
  }
});

test('daily gating follows frozen occurrence rule rather than edited template points', () => {
  const f = ready();
  const rt = f.app.routines.save({ title: '清单', anchor: '2026-11-09', items: [{ title: '冻结奖励', pointsUnits: 700 }, { title: '冻结零分', pointsUnits: 0 }] });
  f.app.routines.materialize(); f.app.rewards.status(f.rewardId, 'paused');
  const raw = JSON.parse(exportBackup(f.app.store.getState()));
  raw.life.routines[0].items[0].pointsUnits = 0; raw.life.routines[0].items[1].pointsUnits = 900;
  // Legacy snapshots may omit pointsUnits; their saved reward rule is authoritative.
  delete raw.life.occurrences[0].items[0].pointsUnits;
  const g = fixture(JSON.stringify(raw)), [paid, free] = g.life().occurrences[0].items;
  assert.ok(routineCompletionIssue(g.life(), paid, '2026-11-09'));
  assert.throws(() => g.app.routines.complete(rt, '2026-11-09', paid.id), /暂停/);
  assert.equal(routineCompletionIssue(g.life(), free, '2026-11-09'), null);
  g.app.routines.complete(rt, '2026-11-09', free.id);
  assert.equal(g.life().entries.length, 0);
});

test('daily skip and reversal remain available while reward collection is blocked', () => {
  const f = ready();
  const rt = f.app.routines.save({ title: '清单', anchor: '2026-11-09', items: [{ title: '已完成', pointsUnits: 700 }, { title: '待做', pointsUnits: 300 }] });
  const [first, second] = f.life().routines[0].items;
  f.app.routines.complete(rt, '2026-11-09', first.id); f.app.rewards.status(f.rewardId, 'paused');
  f.app.routines.complete(rt, '2026-11-09', first.id, 'todo');
  assert.equal(rewardTotal(f.life(), f.rewardId), 0);
  f.app.routines.complete(rt, '2026-11-09', second.id, 'skipped');
  assert.equal(f.life().occurrences[0].items[1].status, 'skipped');
  assert.throws(() => f.app.routines.complete(rt, '2026-11-09', first.id), /暂停/);
  f.app.rewards.status(f.rewardId, 'active'); f.app.routines.complete(rt, '2026-11-09', first.id);
  assert.equal(rewardTotal(f.life(), f.rewardId), 700);
  assert.equal(rewardStats(f.life(), { group: 'kind' }).rows[0].title, '日常');
  assert.equal(parseBackup(exportBackup(f.app.store.getState())).schemaVersion, 6);
});
