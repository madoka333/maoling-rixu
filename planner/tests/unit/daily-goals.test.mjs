import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, createStorage, buildContext, parseBackup, isDoneOn, selectAiContextPlans, normalizeResult, AI_POLICY_VERSION } from '../../web/src/index.js';
import { isDailyGoalDone, isDailyGoalPlanned } from '../../web/src/domain/plan-goals.js';

function setup() {
  let now = +new Date(2026, 9, 31, 9);
  const data = new Map();
  const storage = createStorage(() => ({ getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }));
  return { app: createRixu({ storage, clock: () => now }), now: () => now, advance: () => { now = +new Date(2026, 10, 1, 9); } };
}
const goal = { title: '英语每天两小时', date: null, start: null, durationMin: null, dailyMin: 120 };
function decision(a, id) {
  return a.app.decisions.save({ model: 'test', contextHash: buildContext(a.app.store.getState(), new Date(a.now())).contextHash,
    result: { verdict: '先学英语', summary: '', order: [{ plan_id: id, rank: 1, suggested_date: '2026-10-31', suggested_start: '10:00', duration_min: 120, why: '' }], next_action: null, warnings: [], defer: [] } });
}
test('每日目标自动入 AI、生成当天执行项、完成跨日继续，备份保留', () => {
  const a = setup(), id = a.app.plans.create(goal);
  assert.equal(buildContext(a.app.store.getState(), new Date(a.now())).context.plans[0].dailyMin, 120);
  const token = a.app.decisions.apply(decision(a, id));
  let state = a.app.store.getState();
  const child = state.plans.find(p => p.sourceGoalId === id);
  assert.ok(child); assert.equal(child.durationMin, 120);
  assert.equal(state.plans.find(p => p.id === id).date, null);
  assert.equal(selectAiContextPlans(state.plans, new Date(a.now())).plans.some(p => p.id === id), false);
  a.app.plans.setDone(child.id, true, '2026-10-31');
  assert.equal(isDoneOn(a.app.store.getState().plans.find(p => p.id === id), '2026-10-31'), true);
  assert.throws(() => a.app.decisions.undo(token), /已被编辑/);
  a.advance(); state = a.app.store.getState();
  assert.equal(selectAiContextPlans(state.plans, new Date(a.now())).plans.some(p => p.id === id), true);
  assert.equal(isDoneOn(state.plans.find(p => p.id === id), '2026-11-01'), false);
  assert.equal(parseBackup(a.app.settings.export()).plans.find(p => p.id === id).dailyMin, 120);
});
test('撤回 AI 排期删除派生项并恢复每日目标；拒绝缩短时长和跨日', () => {
  const a = setup(), id = a.app.plans.create(goal), d = decision(a, id);
  const token = a.app.decisions.apply(d);
  a.app.decisions.undo(token);
  assert.equal(a.app.store.getState().plans.length, 1);
  assert.equal(a.app.store.getState().plans[0].dailyPlannedDate, null);
  const result = a.app.store.getState().decisions[0].result;
  const bad = structuredClone(result); bad.order[0].duration_min = 30;
  assert.equal(normalizeResult(bad, a.app.store.getState().plans, a.now()).rejected.length, 1);
  bad.order[0].duration_min = 120; bad.order[0].suggested_date = '2026-11-01';
  assert.equal(normalizeResult(bad, a.app.store.getState().plans, a.now()).rejected.length, 1);
});
test('每日执行项固定归属日期，删除撤回同步父目标，旧执行项不能被 AI 搬到新日期', () => {
  const a = setup(), id = a.app.plans.create(goal);
  a.app.decisions.apply(decision(a, id));
  const child = a.app.store.getState().plans.find(p => p.sourceGoalId === id);
  assert.throws(() => a.app.plans.update(child.id, { date: '2026-11-01' }), /原日期/);
  const removed = a.app.plans.remove(child.id);
  assert.equal(a.app.store.getState().plans.find(p => p.id === id).dailyPlannedDate, null);
  a.app.plans.restore(removed);
  assert.equal(a.app.store.getState().plans.find(p => p.id === id).dailyPlannedDate, '2026-10-31');
  assert.equal(selectAiContextPlans(a.app.store.getState().plans, new Date(a.now())).plans.some(p => p.id === id), false);
  a.advance();
  const raw = { verdict: '今日目标', summary: '', order: [
    { plan_id: id, rank: 1, suggested_date: '2026-11-01', suggested_start: '10:00', duration_min: 120, why: '' },
    { plan_id: child.id, rank: 2, suggested_date: '2026-11-01', suggested_start: '14:00', duration_min: 120, why: '' }
  ], next_action: null, warnings: [], defer: [] };
  const parsed = normalizeResult(raw, a.app.store.getState().plans, a.now());
  assert.equal(parsed.rejected.length, 1);
  assert.equal(parsed.result.order[0].plan_id, id);
  const d = a.app.decisions.save({ model: 'test', contextHash: buildContext(a.app.store.getState(), new Date(a.now())).contextHash, result: raw });
  a.app.decisions.apply(d);
  assert.equal(a.app.store.getState().plans.filter(p => p.sourceGoalId === id && p.date === '2026-11-01').length, 1);
});

const find = (a, id) => a.app.store.getState().plans.find(p => p.id === id);
function execution(a, goalId, date = '2026-10-31', extra = {}) {
  return a.app.plans.create({ title: '目标执行项', date, start: '10:00', durationMin: 120, sourceGoalId: goalId, ...extra });
}
function rawOrder(id, overrides = {}) {
  return { verdict: '排期', summary: '', order: [{ plan_id: id, rank: 1, suggested_date: '2026-10-31',
    suggested_start: '14:00', duration_min: 120, why: '', ...overrides }], next_action: null, warnings: [], defer: [] };
}

test('模式切换清理可选字段，已完成普通计划转每日规范化', () => {
  const a = setup();
  const id = a.app.plans.create({ title: '普通计划', date: '2026-10-31', start: '10:00', durationMin: 120, status: 'done' });
  a.app.plans.update(id, { ...goal });
  assert.equal(find(a, id).status, 'todo');
  assert.equal(find(a, id).completedAt, null);
  assert.equal(isDailyGoalDone(find(a, id), '2026-10-31'), false);
  a.app.plans.setDone(id);
  assert.deepEqual(find(a, id).dailyDoneDates, ['2026-10-31']);
  a.app.plans.update(id, { dailyMin: '' });
  for (const key of ['dailyMin', 'dailyDoneDates', 'dailyPlannedDate']) assert.equal(Object.hasOwn(find(a, id), key), false);
  assert.equal(find(a, id).lastDoneDate, null);
  a.app.plans.update(id, { dailyMin: 120 });
  const child = execution(a, id);
  a.app.plans.update(child, { sourceGoalId: '' });
  assert.equal(Object.hasOwn(find(a, child), 'sourceGoalId'), false);
  assert.equal(Object.hasOwn(find(a, child), 'goalDurationMin'), false);
  assert.equal(isDailyGoalPlanned(find(a, id), '2026-10-31', a.app.store.getState().plans), false);
});

test('执行项所有写入入口拒绝非法转换，保留时长快照且父分钟不追改', () => {
  const a = setup(), id = a.app.plans.create(goal), child = execution(a, id);
  assert.equal(find(a, child).goalDurationMin, 120);
  a.app.plans.update(id, { dailyMin: 180 });
  assert.equal(find(a, child).goalDurationMin, 120);
  for (const patch of [
    { date: '2026-11-01' }, { repeat: 'daily' }, { date: null, start: null, durationMin: null },
    { date: null, start: null, durationMin: null, dailyMin: 120 }, { durationMin: 30 },
    { start: '23:00' }, { goalDurationMin: 30, durationMin: 30 },
    { sourceGoalId: null, repeat: 'daily' }
  ]) assert.throws(() => a.app.plans.update(child, patch), /每日定量任务执行项/);
  a.app.plans.update(child, { start: '12:00', durationMin: 150 });
  a.app.plans.update(child, { start: '22:00', durationMin: 120 }); // Exact midnight is allowed.
  assert.equal(find(a, child).goalDurationMin, 120);
  assert.throws(() => execution(a, id, '2026-11-01'), /缩短目标时长/);
  assert.throws(() => execution(a, id, '2026-11-01', { goalDurationMin: 30 }), /当前目标时长/);
  assert.throws(() => execution(a, id, '2026-11-01', { repeat: 'daily', durationMin: 180 }), /每日定量任务执行项/);
  const backup = parseBackup(a.app.settings.export());
  assert.equal(backup.plans.find(p => p.id === child).goalDurationMin, 120);
});

test('完成和恢复历史执行项不覆盖今日状态，update/status与setDone双向同步', () => {
  const a = setup(), id = a.app.plans.create(goal), old = execution(a, id);
  a.advance();
  const current = execution(a, id, '2026-11-01');
  a.app.plans.update(current, { status: 'done' });
  a.app.plans.update(old, { status: 'done' });
  assert.deepEqual(find(a, id).dailyDoneDates, ['2026-10-31', '2026-11-01']);
  assert.equal(find(a, id).lastDoneDate, '2026-11-01');
  assert.equal(isDailyGoalDone(find(a, id), '2026-10-31'), true);
  const removed = a.app.plans.remove(old);
  a.app.plans.restore(removed);
  assert.equal(find(a, id).dailyPlannedDate, '2026-11-01');
  assert.equal(find(a, id).lastDoneDate, '2026-11-01');
  a.app.plans.setDone(old, false);
  assert.equal(isDailyGoalDone(find(a, id), '2026-10-31'), false);
  assert.equal(isDailyGoalDone(find(a, id), '2026-11-01'), true);
  const undone = a.app.plans.remove(old);
  a.app.plans.restore(undone);
  assert.equal(find(a, current).status, 'done');
  a.app.plans.update(id, { status: 'todo' });
  assert.equal(find(a, current).status, 'todo');
  assert.equal(find(a, current).completedAt, null);
  a.app.plans.update(id, { status: 'done' });
  assert.equal(find(a, id).status, 'todo');
  assert.equal(find(a, id).completedAt, null);
  assert.equal(find(a, current).status, 'done');
  a.app.plans.setDone(id, true, '2026-10-31');
  assert.equal(find(a, old).status, 'done');
  a.app.plans.setDone(id, false, '2026-10-31');
  assert.equal(find(a, old).status, 'todo');
  assert.equal(find(a, current).status, 'done');
  const backup = parseBackup(a.app.settings.export());
  assert.deepEqual(backup.plans.find(p => p.id === id).dailyDoneDates, ['2026-11-01']);
});

test('旧完成标记迁入历史数组，数组优先，实际子项决定排期', () => {
  const a = setup(), id = a.app.plans.create({ ...goal, lastDoneDate: '2026-11-01' });
  assert.equal(isDailyGoalDone(find(a, id), '2026-11-01'), true);
  a.app.plans.setDone(id, true, '2026-10-31');
  assert.deepEqual(find(a, id).dailyDoneDates, ['2026-10-31', '2026-11-01']);
  assert.equal(isDailyGoalDone({ ...find(a, id), dailyDoneDates: [] }, '2026-11-01'), false);
  a.app.plans.setDone(id, false, '2026-10-31');
  a.app.plans.update(id, { dailyPlannedDate: '2026-10-31' });
  assert.equal(selectAiContextPlans(a.app.store.getState().plans, new Date(a.now())).plans.some(p => p.id === id), true);
  execution(a, id);
  a.app.plans.update(id, { dailyPlannedDate: null });
  assert.equal(isDailyGoalPlanned(find(a, id), '2026-10-31', a.app.store.getState().plans), true);
  assert.equal(selectAiContextPlans(a.app.store.getState().plans, new Date(a.now())).plans.some(p => p.id === id), false);
  assert.equal(AI_POLICY_VERSION, 3);
});

test('父目标切换类型或删除解除子项关联，恢复父目标不会重新绑定', () => {
  for (const mode of ['switch', 'remove']) {
    const a = setup(), id = a.app.plans.create(goal), child = execution(a, id);
    if (mode === 'switch') a.app.plans.update(id, { dailyMin: null, date: '2026-10-31', start: '15:00', durationMin: 30, repeat: 'daily' });
    else {
      const removed = a.app.plans.remove(id);
      a.app.plans.restore(removed);
    }
    assert.equal(find(a, child).sourceGoalId, undefined);
    assert.equal(find(a, child).goalDurationMin, undefined);
    assert.equal(find(a, child).durationMin, 120);
    a.app.plans.update(child, { date: '2026-11-02', durationMin: 30 });
    assert.equal(find(a, child).date, '2026-11-02');
  }
});

test('AI执行项重排与人工规则一致，并在应用及撤回保留快照', () => {
  const a = setup(), id = a.app.plans.create(goal), child = execution(a, id);
  a.app.plans.update(id, { dailyMin: 180 });
  for (const patch of [{ duration_min: 30 }, { suggested_start: '23:00' }, { suggested_date: '2026-11-01' }]) {
    assert.equal(normalizeResult(rawOrder(child, patch), a.app.store.getState().plans, a.now()).rejected.length, 1);
  }
  const parsed = normalizeResult(rawOrder(child), a.app.store.getState().plans, a.now());
  assert.equal(parsed.rejected.length, 0);
  const d = a.app.decisions.save({ model: 'test', contextHash: buildContext(a.app.store.getState(), new Date(a.now())).contextHash, result: rawOrder(child) });
  const token = a.app.decisions.apply(d);
  assert.equal(find(a, child).start, '14:00');
  assert.equal(find(a, child).goalDurationMin, 120);
  a.app.decisions.undo(token);
  assert.equal(find(a, child).start, '10:00');
  assert.equal(find(a, child).goalDurationMin, 120);
});

test('旧非法执行项可读库和保存其他记录，所有执行项写入口拒绝非法状态', () => {
  const a = setup(), id = a.app.plans.create(goal), child = execution(a, id);
  const legacy = JSON.parse(a.app.settings.export());
  Object.assign(legacy.plans.find(p => p.id === child), { start: '23:30', repeat: 'daily' });
  delete legacy.plans.find(p => p.id === child).goalDurationMin;
  const state = parseBackup(JSON.stringify(legacy));
  const b = createRixu({ storage: { load: () => ({ state }), save: () => null }, clock: a.now });
  b.plans.update(id, { title: '仍可编辑父目标' });
  assert.throws(() => b.plans.update(child, { title: '非法子项' }), /每日定量任务执行项/);
  assert.throws(() => b.plans.setDone(child), /每日定量任务执行项/);
  const removed = b.plans.remove(child);
  assert.throws(() => b.plans.restore(removed), /每日定量任务执行项/);
  assert.throws(() => b.plans.create(removed), /每日定量任务执行项/);
  const validLegacy = { ...removed, repeat: 'none', start: '10:00' };
  b.plans.restore(validLegacy);
  assert.equal(b.store.getState().plans.find(p => p.id === child).goalDurationMin, 120);
  b.plans.update(child, { durationMin: 150 });
  assert.throws(() => b.plans.update(child, { durationMin: 119 }), /缩短目标时长/);
});

test('旧执行项AI重排以自身时长回退快照，恢复孤立执行项为独立计划', () => {
  const a = setup(), id = a.app.plans.create(goal), child = execution(a, id);
  const state = JSON.parse(a.app.settings.export());
  delete state.plans.find(p => p.id === child).goalDurationMin;
  const b = createRixu({ storage: { load: () => ({ state }), save: () => null }, clock: a.now });
  b.plans.update(id, { dailyMin: 180 });
  assert.equal(normalizeResult(rawOrder(child, { duration_min: 119 }), b.store.getState().plans, a.now()).rejected.length, 1);
  const d = b.decisions.save({ model: 'test', contextHash: buildContext(b.store.getState(), new Date(a.now())).contextHash,
    result: rawOrder(child, { duration_min: 150 }) });
  b.decisions.apply(d);
  assert.equal(b.store.getState().plans.find(p => p.id === child).goalDurationMin, 120);
  const removed = b.plans.remove(child);
  b.plans.remove(id);
  b.plans.restore(removed);
  const restored = b.store.getState().plans.find(p => p.id === child);
  assert.equal(restored.sourceGoalId, undefined);
  assert.equal(restored.goalDurationMin, undefined);
  assert.equal(restored.durationMin, 150);
});

test('update可传requirePersist，保存失败时计划与完成同步均原子回滚', () => {
  const a = setup(), id = a.app.plans.create(goal), child = execution(a, id);
  const state = a.app.store.getState();
  const b = createRixu({ storage: { load: () => ({ state }), save: () => '磁盘不可写' }, clock: a.now });
  assert.throws(() => b.plans.update(child, { status: 'done' }, { requirePersist: true }), /未生效/);
  assert.equal(b.store.getState().plans.find(p => p.id === child).status, 'todo');
  assert.equal(isDailyGoalDone(b.store.getState().plans.find(p => p.id === id), '2026-10-31'), false);
});

test('旧备份孤立执行项读取为独立计划，仍可编辑完成', () => {
  const a = setup(), id = a.app.plans.create(goal), child = execution(a, id);
  const raw = structuredClone(a.app.store.getState());
  raw.plans = raw.plans.filter(plan => plan.id !== id);
  const b = createRixu({ storage: { load: () => ({ state: raw, error: null }), save: () => null }, clock: a.now });
  assert.equal(b.store.getState().plans[0].sourceGoalId, undefined);
  assert.equal(b.store.getState().plans[0].goalDurationMin, undefined);
  b.plans.update(child, { title: '独立执行项', date: '2026-11-01' });
  b.plans.setDone(child, true);
  assert.equal(b.store.getState().plans[0].status, 'done');
  assert.equal(parseBackup(JSON.stringify(raw)).plans[0].sourceGoalId, undefined);
});

test('旧无规划仍需选择今天，每日目标严格校验', () => {
  const a = setup(); a.app.plans.create({ ...goal, dailyMin: null });
  assert.equal(selectAiContextPlans(a.app.store.getState().plans, new Date(a.now())).stats.todoCount, 0);
  for (const dailyMin of [0, -1, 481, 1.5, '120']) assert.throws(() => a.app.plans.create({ ...goal, dailyMin }), /每日定量任务/);
});
