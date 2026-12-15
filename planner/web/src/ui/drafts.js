import { tr } from '../i18n/index.js';
import { validDate, validTime } from '../core/date.js';

const keys = { plan: 'maolingrixu.draft.plan.v1', memo: 'maolingrixu.draft.memo.v1' };
function clean(kind, value) {
  if (!value || typeof value !== 'object') throw Error(tr('草稿无效'));
  const text = (key, max) => {
    if (typeof value[key] !== 'string' || value[key].length > max) throw Error(tr('草稿字段无效'));
    return value[key];
  };
  if (kind === 'memo') {
    if (typeof value.pinned !== 'boolean') throw Error(tr('草稿字段无效'));
    return { body: text('body', 2000), pinned: value.pinned };
  }
  const date = key => {
    if (value[key] == null || value[key] === '') return null;
    if (!validDate(value[key])) throw Error(tr('草稿日期无效'));
    return value[key];
  };
  if (value.start != null && value.start !== '' && !validTime(value.start)) throw Error(tr('草稿时间无效'));
  if (value.durationMin != null && !Number.isFinite(value.durationMin)) throw Error(tr('草稿时长无效'));
  if (!['high', 'medium', 'low'].includes(value.priority) || !['none', 'daily', 'weekly'].includes(value.repeat)) throw Error(tr('草稿选项无效'));
  if (!Array.isArray(value.repeatDays) || value.repeatDays.length > 7 || value.repeatDays.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw Error(tr('草稿星期无效'));
  if (value.planType != null && !['scheduled', 'ai', 'backlog'].includes(value.planType)) throw Error(tr('草稿计划类型无效'));
  for (const key of ['dailyHours', 'dailyMinutes']) if (value[key] != null && (typeof value[key] !== 'string' || value[key].length > 12)) throw Error(tr('草稿每日时长无效'));
  if (value.objectiveRef != null && (!/^[A-Za-z0-9_-]{1,120}$/.test(value.objectiveRef.goalId) || !/^[A-Za-z0-9_-]{1,120}$/.test(value.objectiveRef.childId))) throw Error(tr('草稿目标归属无效'));
  return { ...(value.objectiveRef ? { objectiveRef: { goalId: value.objectiveRef.goalId, childId: value.objectiveRef.childId } } : {}), title: text('title', 80), note: text('note', 1000), unscheduled: value.unscheduled === true, date: date('date'), start: value.start || null,
    ...(value.planType ? { planType: value.planType } : {}),
    ...(typeof value.dailyEnabled === 'boolean' ? { dailyEnabled: value.dailyEnabled } : {}),
    ...(value.dailyHours != null ? { dailyHours: value.dailyHours } : {}),
    ...(value.dailyMinutes != null ? { dailyMinutes: value.dailyMinutes } : {}),
    ...(value.dailyMin != null ? { dailyMin: Number.isFinite(value.dailyMin) ? value.dailyMin : null } : {}),
    durationMin: value.durationMin ?? null, priority: value.priority, repeat: value.repeat,
    repeatDays: [...new Set(value.repeatDays)], repeatEndDate: date('repeatEndDate'), aiPlanningDate: date('aiPlanningDate') };
}

export function createDraftCache(getStorage = () => globalThis.localStorage, clock = Date.now) {
  const records = new Map();
  function record(kind) {
    if (kind !== 'plan' && kind !== 'memo') throw Error(tr('草稿类型无效'));
    if (records.has(kind)) return records.get(kind);
    const entry = { value: null, error: null, blocked: false, persisted: true, revision: 0 };
    try {
      const raw = getStorage().getItem(keys[kind]);
      if (raw !== null) {
        if (raw.length > 20000) throw Error(tr('草稿过大'));
        const saved = JSON.parse(raw);
        if (saved.version !== 1 || saved.kind !== kind) throw Error(tr('草稿版本无效'));
        entry.value = clean(kind, saved.values);
      }
    } catch {
      entry.blocked = true;
      entry.error = tr('旧草稿无法读取，原文已保留；清空草稿后可重新保存。');
    }
    records.set(kind, entry);
    return entry;
  }
  const snapshot = kind => structuredClone(record(kind));
  return {
    get: snapshot,
    put(kind, values) {
      const entry = record(kind), next = clean(kind, values);
      const changed = JSON.stringify(next) !== JSON.stringify(entry.value);
      if (changed) { entry.value = next; entry.revision++; if (entry.blocked) entry.persisted = false; }
      if (entry.blocked) {
        entry.error = tr('旧草稿无法读取，原文已保留；当前输入仅在本次会话，清空后可重新保存。');
        return snapshot(kind);
      }
      if (!changed && entry.persisted && !entry.error) return snapshot(kind);
      try {
        getStorage().setItem(keys[kind], JSON.stringify({ version: 1, kind, values: next, savedAt: clock() }));
        entry.error = null; entry.persisted = true;
      } catch {
        entry.error = tr('草稿未能保存到本机，仅在本次会话中保留；请勿依赖刷新恢复。');
        entry.persisted = false;
      }
      return snapshot(kind);
    },
    clear(kind, { allowBlocked = false } = {}) {
      const entry = record(kind);
      if (entry.blocked && allowBlocked !== true) return snapshot(kind);
      try {
        getStorage().removeItem(keys[kind]);
        entry.value = null; entry.error = null; entry.blocked = false; entry.persisted = true; entry.revision++;
      } catch { entry.error = tr('草稿未能清空，旧草稿可能再次出现；请重试。'); }
      return snapshot(kind);
    }
  };
}
