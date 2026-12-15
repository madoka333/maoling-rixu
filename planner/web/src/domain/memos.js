import { tr } from '../i18n/index.js';
import { assert } from '../core/errors.js';
import { id } from '../core/id.js';
import { memoFields } from './validation.js';
export function compareMemos(first, second) {
  if (first.pinned !== second.pinned) return first.pinned ? -1 : 1;
  return second.updatedAt - first.updatedAt;
}

export function searchMemos(memos, query = '') {
  const q = query.trim().toLocaleLowerCase();
  return memos.filter(m => m.body.toLocaleLowerCase().includes(q))
    .sort(compareMemos);
}
export function createMemos(store, clock = Date.now) {
  const commit = mutate => store.updateMemos
    ? store.updateMemos(mutate)
    : store.update(mutate, { requirePersist: true });
  return {
    create(input) {
      const now = clock(), m = { id: id('me'), ...memoFields(input), createdAt: now, updatedAt: now };
      commit(s => { s.memos.push(m); });
      return m.id;
    },
    update(memoId, patch) {
      commit(s => {
        const index = s.memos.findIndex(m => m.id === memoId);
        assert(index >= 0, tr('备忘已不存在'), 'NOT_FOUND');
        const m = s.memos[index];
        s.memos[index] = { ...m, ...memoFields({ ...m, ...patch }), updatedAt: clock() };
      });
    },
    remove(memoId) {
      let removed;
      commit(s => {
        const index = s.memos.findIndex(m => m.id === memoId);
        assert(index >= 0, tr('备忘已不存在'), 'NOT_FOUND');
        [removed] = s.memos.splice(index, 1);
      });
      return { ...removed };
    },
    restore(memo) {
      commit(s => {
        assert(!s.memos.some(m => m.id === memo.id), tr('备忘已经存在'));
        s.memos.push(memo);
      });
    }
  };
}
