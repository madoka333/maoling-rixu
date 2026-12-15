import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContext, createRixu, createStorage, emptyState, STORAGE_KEY } from '../../web/src/index.js';

function setup(clock) {
  const state = emptyState();
  state.memos = [{ id: 'me_original', body: 'Original content', pinned: true, createdAt: 1, updatedAt: 1 }];
  state.settings.apiKey = 'local-key';
  let persisted = JSON.stringify(state), failing = true, notifications = 0;
  const app = createRixu({ clock, storage: createStorage(() => ({
    getItem: () => persisted,
    setItem(key, value) {
      assert.equal(key, STORAGE_KEY);
      if (failing) throw new Error('synthetic quota failure');
      persisted = value;
    }
  })) });
  app.store.subscribe(() => notifications++);
  return { app, disk: () => persisted, fail: value => { failing = value; }, notifications: () => notifications };
}

for (const kind of ['import', 'clear']) {
  test(kind + ': failed replacement and undo are atomic, and can be retried', () => {
    const f = setup(), { app } = f;
    const original = app.store.getState(), originalDisk = f.disk();
    const run = () => kind === 'import' ? app.settings.import(JSON.stringify(emptyState())) : app.settings.clearContents();
    assert.throws(run, { code: 'PERSIST_FAILED' });
    assert.equal(app.store.getState(), original);
    assert.equal(f.disk(), originalDisk);
    assert.equal(app.store.getStatus().revision, 0);
    assert.equal(f.notifications(), 0);
    f.fail(false);
    const undo = run(), replaced = app.store.getState(), replacedDisk = f.disk();
    assert.equal(replaced.memos.length, 0);
    assert.equal(replaced.settings.apiKey, 'local-key');
    assert.equal(app.store.getStatus().revision, 1);
    assert.equal(f.notifications(), 1);
    f.fail(true);
    assert.throws(undo, { code: 'PERSIST_FAILED' });
    assert.equal(app.store.getState(), replaced);
    assert.equal(f.disk(), replacedDisk);
    assert.equal(app.store.getStatus().revision, 1);
    assert.equal(f.notifications(), 1);
    f.fail(false);
    undo();
    assert.deepEqual(app.store.getState(), original);
    assert.deepEqual(JSON.parse(f.disk()), original);
    assert.equal(app.store.getStatus().revision, 2);
    assert.equal(f.notifications(), 2);
    assert.throws(undo, { code: 'UNDO_CONFLICT' });
  });
}

test('blocked unreadable storage is not replaced by import or clear', () => {
  const raw = '{broken';
  let writes = 0;
  const app = createRixu({ storage: createStorage(() => ({ getItem: () => raw, setItem: () => writes++ })) });
  const before = app.store.getState();
  assert.throws(() => app.settings.import(JSON.stringify(emptyState())), { code: 'PERSIST_FAILED' });
  assert.throws(() => app.settings.clearContents(), { code: 'PERSIST_FAILED' });
  assert.equal(app.store.getState(), before);
  assert.equal(app.store.getStatus().revision, 0);
  assert.equal(raw, '{broken');
  assert.equal(writes, 0);
});

test('a later edit invalidates a previously failed undo', () => {
  const f = setup(), { app } = f;
  f.fail(false);
  const undo = app.settings.clearContents();
  f.fail(true);
  assert.throws(undo, { code: 'PERSIST_FAILED' });
  f.fail(false);
  app.memos.create({ body: 'Keep this later edit' });
  const afterEdit = app.store.getState(), disk = f.disk();
  assert.throws(undo, { code: 'UNDO_CONFLICT' });
  assert.equal(app.store.getState(), afterEdit);
  assert.equal(f.disk(), disk);
});

function expectRejectedWrite(f, action) {
  f.fail(true);
  const { store } = f.app;
  const before = store.getState(), disk = f.disk(), revision = store.getStatus().revision;
  const notifications = f.notifications();
  assert.throws(action, { code: 'PERSIST_FAILED' });
  assert.equal(store.getState(), before);
  assert.equal(store.getStatus().revision, revision);
  assert.equal(f.notifications(), notifications);
  assert.equal(f.disk(), disk);
  f.fail(false);
}

test('memo writes: rejected changes never reach the list, later saves or observers', () => {
  const f = setup(), { app } = f;
  const { memos } = app;
  const [original] = app.store.getState().memos;
  const toggle = () => memos.update(original.id, { pinned: false });
  expectRejectedWrite(f, toggle);
  expectRejectedWrite(f, () => memos.update(original.id, { body: 'Edited' }));
  const create = () => memos.create({ body: 'New memo' });
  expectRejectedWrite(f, create);
  const id = create();
  assert.deepEqual(JSON.parse(f.disk()).memos[0], original);
  assert.equal(app.store.getState().memos.length, 2);
  toggle();
  assert.equal(JSON.parse(f.disk()).memos[0].pinned, false);
  expectRejectedWrite(f, () => memos.remove(id));
  const removed = memos.remove(id);
  expectRejectedWrite(f, () => memos.restore(removed));
  memos.restore(removed);
  assert.deepEqual(JSON.parse(f.disk()).memos, app.store.getState().memos);
  assert.equal(app.store.getState().memos.length, 2);
  assert.equal(f.notifications(), 4);
});

function scheduledPlans() {
  const now = +new Date(2027, 0, 4, 9), date = '2027-01-04';
  const f = setup(() => now), { app } = f;
  f.fail(false);
  const plan = app.plans.create({ title: 'Read', date, start: '10:20', durationMin: 30 });
  const goal = app.plans.create({ title: 'Practice', date: null, start: null, durationMin: null, dailyMin: 30 });
  const order = [plan, goal].map((id, i) => ({ plan_id: id, rank: i + 1, suggested_date: date,
    suggested_start: i ? '12:00' : '11:00', duration_min: 30, why: '' }));
  const decision = app.decisions.save({ model: 'mock',
    contextHash: buildContext(app.store.getState(), new Date(now)).contextHash,
    result: { verdict: 'Study', summary: '', order, next_action: null, warnings: [], defer: [] } });
  return { f, plan, goal, decision };
}

test('AI schedule: failed apply and undo preserve plan, daily execution and decision together', () => {
  const { f, plan, goal, decision } = scheduledPlans();
  const { decisions, store } = f.app;
  const before = store.getState();
  const apply = () => decisions.apply(decision);
  expectRejectedWrite(f, apply);
  assert.equal(decisions.preview(decision).changes.length, 2);
  const token = apply(), applied = store.getState();
  assert.equal(applied.plans.find(p => p.id === plan).start, '11:00');
  assert.equal(applied.plans.filter(p => p.sourceGoalId === goal).length, 1);
  assert.ok(applied.decisions[0].appliedAt);
  assert.deepEqual(JSON.parse(f.disk()), applied);
  assert.throws(apply, { code: 'ALREADY_APPLIED' });
  const undo = () => decisions.undo(token);
  expectRejectedWrite(f, undo);
  expectRejectedWrite(f, undo);
  undo();
  assert.deepEqual(store.getState(), before);
  assert.deepEqual(JSON.parse(f.disk()), before);
  assert.throws(undo, { code: 'UNDO_EXPIRED' });
});

test('AI schedule: retrying a failed undo never overwrites a newer edit', () => {
  const { f, plan, decision } = scheduledPlans(), { app } = f;
  const token = app.decisions.apply(decision);
  const undo = () => app.decisions.undo(token);
  expectRejectedWrite(f, undo);
  app.plans.update(plan, { title: 'New title' }, { requirePersist: true });
  const newer = app.store.getState(), disk = f.disk();
  assert.throws(undo, { code: 'UNDO_CONFLICT' });
  assert.equal(app.store.getState(), newer);
  assert.equal(f.disk(), disk);
});

test('a memo edit shares unrelated immutable data and keeps previous snapshots unchanged', () => {
  const f = setup(() => 20), { app } = f;
  f.fail(false);
  const other = app.memos.create({ body: 'Other' });
  const before = app.store.getState();
  app.memos.update('me_original', { pinned: false, body: 'Edited' });
  const after = app.store.getState();
  assert.notEqual(after, before);
  for (const key of Object.keys(before)) {
    if (key !== 'memos') assert.equal(after[key], before[key], key);
  }
  assert.notEqual(after.memos, before.memos);
  assert.notEqual(after.memos[0], before.memos[0]);
  assert.equal(after.memos[1], before.memos[1]);
  assert.equal(before.memos[0].pinned, true);
  assert.equal(after.memos[0].body, 'Edited');
  assert.ok(Object.isFrozen(after.memos) && Object.isFrozen(after.memos[0]));
  const removed = app.memos.remove(other);
  assert.equal(app.store.getState().memos[0], after.memos[0]);
  removed.body = 'Restored';
  app.memos.restore(removed);
  removed.body = 'Outside change';
  assert.equal(after.memos[1].body, 'Other');
  assert.equal(app.store.getState().memos[1].body, 'Restored');
  assert.deepEqual(JSON.parse(f.disk()).memos, app.store.getState().memos);
});

test('memo-only updates validate restored data, refuse duplicate IDs and cannot change other modules', () => {
  const f = setup(() => 42), { app } = f;
  f.fail(false);
  const before = app.store.getState(), disk = f.disk(), [original] = before.memos;
  for (const patch of [{ pinned: 'yes' }, { body: ' ' }, { id: 'pl_bad' }, { updatedAt: -1 }]) {
    assert.throws(() => app.memos.restore({ ...original, id: 'me_new', ...patch }), { code: 'VALIDATION' });
  }
  const change = app.store.updateMemos;
  assert.throws(() => change(s => { s.memos.push(original); }), { code: 'VALIDATION' });
  assert.throws(() => change(s => { s.memos.length = 10001; }), { code: 'VALIDATION' });
  assert.throws(() => change(s => { delete s.memos[0]; }), { code: 'VALIDATION' });
  assert.throws(() => change(s => { s.memos[0].body = 'mutated'; }), TypeError);
  assert.throws(() => change(() => Promise.resolve()), { code: 'VALIDATION' });
  assert.equal(app.store.getState(), before);
  assert.equal(f.disk(), disk);
  assert.equal(f.notifications(), 0);
  change(s => { s.plans = ['not a plan']; });
  assert.equal(app.store.getState().plans, before.plans);
});

test('memo-only saves never replace unreadable records', () => {
  let writes = 0;
  const app = createRixu({ storage: createStorage(() => ({ getItem: () => '{', setItem: () => writes++ })) });
  const before = app.store.getState();
  assert.throws(() => app.memos.create({ body: 'Do not overwrite' }), { code: 'PERSIST_FAILED' });
  assert.equal(app.store.getState(), before);
  assert.equal(writes, 0);
});
