import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, createStorage, emptyState, STORAGE_KEY } from '../../web/src/index.js';

function setup() {
  const state = emptyState();
  state.memos = [{ id: 'me_original', body: 'Original content', pinned: true, createdAt: 1, updatedAt: 1 }];
  state.settings.apiKey = 'local-key';
  let persisted = JSON.stringify(state), failing = true, notifications = 0;
  const app = createRixu({ storage: createStorage(() => ({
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
