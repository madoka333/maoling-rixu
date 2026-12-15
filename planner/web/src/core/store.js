import { tr } from '../i18n/index.js';
import { assert } from './errors.js';
import { createStorage, validateMemos, validateState } from './storage.js';
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}
export function createStore(storage = createStorage()) {
  const loaded = storage.load();
  // 每次提交生成并冻结一份只读快照；读取方共享它，不再每次 getState 都整份深拷贝。
  let state = deepFreeze(validateState(loaded.state)), error = loaded.error, blocked = !!loaded.error, revision = 0;
  const listeners = new Set();
  const emit = () => {
    const status = api.getStatus();
    for (const listener of listeners) {
      try { listener(state, status); } catch { /* observers cannot break commits */ }
    }
  };
  function persist(next, replaceUnreadable = false) {
    assert(!blocked || replaceUnreadable === true, error || tr('本地存储当前不可写，未保存修改'), 'PERSIST_FAILED');
    let saveError = null;
    try { saveError = storage.save(next); }
    catch (e) { saveError = (e && e.message) || tr('无法保存到本机'); }
    if (saveError) {
      error = tr('无法保存到本机，本次修改未生效；请检查存储空间或权限后重试');
      assert(false, error, 'PERSIST_FAILED');
    }
    state = deepFreeze(next);
    blocked = false;
    revision++;
    error = null;
    emit();
  }
  const api = {
    getState: () => state,
    getStatus: () => ({ error, persistenceBlocked: blocked, revision }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    update(mutator, { requirePersist = false, replaceUnreadable = false } = {}) {
      assert(replaceUnreadable !== true || requirePersist, tr('恢复不可读数据必须先保存到本机'), 'RECOVERY_REQUIRED');
      const draft = structuredClone(state);
      const result = mutator(draft);
      assert(!result || typeof result.then !== 'function', tr('store.update 必须同步执行'));
      const next = validateState(draft);
      if (requirePersist) {
        persist(next, replaceUnreadable);
        return result;
      }
      state = deepFreeze(next);
      revision++;
      if (!blocked) error = storage.save(state);
      emit();
      return result;
    },
    // Memo edits cannot affect cross-module references. Share the immutable
    // parts of the snapshot and use the same durable write as a full update.
    updateMemos(mutator) {
      const draft = { memos: state.memos.slice() };
      const result = mutator(draft);
      assert(!result || typeof result.then !== 'function', tr('store.update 必须同步执行'));
      const memos = validateMemos(draft.memos, state.memos);
      persist({ ...state, memos });
      return result;
    },
    // Explicit UI recovery confirmation is required before replacing corrupt/unreadable storage.
    retrySave({ replaceUnreadable = false } = {}) {
      assert(!blocked || replaceUnreadable, tr('请先确认覆盖不可读取的本地数据'), 'RECOVERY_REQUIRED');
      error = storage.save(state);
      if (!error) blocked = false;
      emit();
      return !error;
    }
  };
  return api;
}
