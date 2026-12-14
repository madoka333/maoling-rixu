import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftCache } from '../../web/src/ui/drafts.js';

const plan = { title: '', note: 'unfinished', unscheduled: false, date: '2026-10-28', start: '11:00', durationMin: 1,
  priority: 'medium', repeat: 'weekly', repeatDays: [1, 3], repeatEndDate: null, aiPlanningDate: null };
function fixture() {
  const data = new Map();
  let writes = 0, failWrite = false, failRemove = false;
  const storage = () => ({ getItem: key => data.get(key) ?? null,
    setItem(key, value) { if (failWrite) throw Error('quota'); writes++; data.set(key, value); },
    removeItem(key) { if (failRemove) throw Error('denied'); data.delete(key); } });
  return { data, storage, cache: createDraftCache(storage, () => 1), writes: () => writes,
    failWrite: v => { failWrite = v; }, failRemove: v => { failRemove = v; } };
}

test('new drafts round-trip partial values independently and expose detached snapshots', () => {
  const f = fixture();
  f.cache.put('plan', plan);
  f.cache.put('memo', { body: '<literal> draft', pinned: true, apiKey: 'must not persist' });
  const reload = createDraftCache(f.storage);
  assert.deepEqual(reload.get('plan').value, plan);
  assert.deepEqual(reload.get('memo').value, { body: '<literal> draft', pinned: true });
  const snapshot = reload.get('memo'); snapshot.value.body = 'tampered';
  assert.equal(reload.get('memo').value.body, '<literal> draft');
  f.cache.clear('memo');
  assert.deepEqual(f.cache.get('plan').value, plan);
  assert.equal(createDraftCache(f.storage).get('memo').value, null);
});

test('plan drafts preserve inactive scheduling and raw daily duration fields', () => {
  const f = fixture();
  const values = { ...plan, unscheduled: true, planType: 'backlog', dailyEnabled: true, dailyHours: '2', dailyMinutes: '' };
  f.cache.put('plan', values);
  assert.deepEqual(createDraftCache(f.storage).get('plan').value, values);
  assert.throws(() => f.cache.put('plan', { ...values, planType: 'invalid' }));
  assert.throws(() => f.cache.put('plan', { ...values, dailyMinutes: '1'.repeat(13) }));
});

test('unchanged drafts avoid extra writes; write and clear failures remain visible and retryable', () => {
  const f = fixture(), memo = { body: 'original', pinned: false };
  const first = f.cache.put('memo', memo);
  f.cache.put('memo', memo);
  assert.equal(f.writes(), 1);
  assert.equal(f.cache.get('memo').revision, first.revision);
  f.failWrite(true);
  const failed = f.cache.put('memo', { ...memo, body: 'latest' });
  assert.equal(failed.persisted, false);
  assert.match(failed.error, /本次会话/);
  assert.equal(failed.value.body, 'latest');
  assert.equal(createDraftCache(f.storage).get('memo').value.body, 'original');
  f.failWrite(false);
  assert.equal(f.cache.put('memo', failed.value).error, null);
  f.failRemove(true);
  assert.match(f.cache.clear('memo').error, /未能清空/);
  assert.equal(createDraftCache(f.storage).get('memo').value.body, 'latest');
  f.failRemove(false);
  assert.equal(f.cache.clear('memo').value, null);
});

test('unreadable draft is preserved until an explicit clear', () => {
  const f = fixture(), key = 'maolingrixu.draft.memo.v1';
  f.data.set(key, '{broken draft');
  assert.equal(f.cache.get('memo').blocked, true);
  f.cache.put('memo', { body: 'session input', pinned: false });
  assert.equal(f.data.get(key), '{broken draft');
  assert.equal(f.cache.get('memo').value.body, 'session input');
  f.cache.clear('memo');
  f.cache.clear('memo', { allowBlocked: 'true' });
  assert.equal(f.data.get(key), '{broken draft');
  assert.equal(f.cache.clear('memo', { allowBlocked: true }).blocked, false);
  f.cache.put('memo', { body: 'new persisted draft', pinned: false });
  assert.equal(createDraftCache(f.storage).get('memo').value.body, 'new persisted draft');
});

test('maximum-length escaped draft can be read again and malformed shapes are rejected', () => {
  const f = fixture(), memo = { body: '\u0001'.repeat(2000), pinned: false };
  f.cache.put('memo', memo);
  assert.deepEqual(createDraftCache(f.storage).get('memo').value, memo);
  assert.throws(() => f.cache.put('memo', { body: 'x'.repeat(2001), pinned: false }));
  assert.throws(() => f.cache.put('plan', { ...plan, repeatDays: [9] }));
  assert.throws(() => f.cache.get('settings'));
  assert.throws(() => f.cache.get('constructor'));
});
