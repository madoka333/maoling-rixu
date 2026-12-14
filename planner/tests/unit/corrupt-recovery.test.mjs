import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, createStorage, emptyState } from '../../web/src/index.js';

function fixture() {
  const original = '{unreadable original';
  let disk = original, fail = false, writes = 0;
  const storage = createStorage(() => ({ getItem: () => disk, setItem: (key, value) => {
    writes++;
    if (fail) throw new Error('synthetic failure');
    disk = value;
  } }));
  const app = createRixu({ storage });
  const backup = emptyState();
  backup.memos = [{ id: 'me_restored', body: 'Recovered backup', pinned: true, createdAt: 1, updatedAt: 1 }];
  Object.assign(backup.settings, { apiBaseUrl: 'https://foreign.example/v1', apiKey: 'foreign-key', model: 'foreign', theme: 'dark', timetableEnabled: true });
  return { app, storage, original, json: JSON.stringify(backup), disk: () => disk, writes: () => writes, fail: value => { fail = value; } };
}

test('unreadable data requires explicit recovery and a valid backup', () => {
  const f = fixture(), before = f.app.store.getState();
  assert.throws(() => f.app.settings.import(f.json), { code: 'PERSIST_FAILED' });
  assert.throws(() => f.app.settings.import(f.json, { replaceUnreadable: 'true' }), { code: 'PERSIST_FAILED' });
  assert.throws(() => f.app.settings.import('{bad', { replaceUnreadable: true }));
  assert.equal(f.app.store.getState(), before);
  assert.equal(f.disk(), f.original);
  assert.equal(f.writes(), 0);
  assert.equal(f.app.store.getStatus().persistenceBlocked, true);
});

test('confirmed recovery is atomic, retryable, and preserves usable local settings', () => {
  const f = fixture(), before = f.app.store.getState(), seen = [];
  f.app.store.subscribe((state, status) => seen.push({ state, status }));
  f.fail(true);
  assert.throws(() => f.app.settings.import(f.json, { replaceUnreadable: true }), { code: 'PERSIST_FAILED' });
  assert.equal(f.disk(), f.original);
  assert.equal(f.app.store.getState(), before);
  assert.equal(f.app.store.getStatus().persistenceBlocked, true);
  assert.equal(f.app.store.getStatus().revision, 0);
  assert.equal(seen.length, 0);
  f.fail(false);
  assert.equal(f.app.settings.import(f.json, { replaceUnreadable: true }), null);
  assert.deepEqual(f.app.store.getState().settings, before.settings);
  assert.equal(f.app.store.getState().memos[0].body, 'Recovered backup');
  assert.deepEqual(JSON.parse(f.disk()), f.app.store.getState());
  assert.equal(f.app.store.getStatus().persistenceBlocked, false);
  assert.equal(f.app.store.getStatus().revision, 1);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].status.persistenceBlocked, false);
  f.app.memos.create({ body: 'Next ordinary save' });
  const reloaded = createRixu({ storage: f.storage });
  assert.equal(reloaded.store.getStatus().persistenceBlocked, false);
  assert.equal(reloaded.store.getState().memos.length, 2);
});

test('store recovery cannot bypass the persistence requirement', () => {
  const f = fixture(), before = f.app.store.getState();
  assert.throws(() => f.app.store.update(s => { s.memos = []; }, { replaceUnreadable: true }), { code: 'RECOVERY_REQUIRED' });
  assert.equal(f.app.store.getState(), before);
  assert.equal(f.disk(), f.original);
  assert.equal(f.writes(), 0);
});
