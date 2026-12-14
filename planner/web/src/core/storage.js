import { assert } from './errors.js';
import { planFields, memoFields, settingsFields, termFields, courseFields } from '../domain/validation.js';
import { validateCourseSchedule } from '../domain/course-schedule.js';
import { normalizeResult } from '../ai/parse.js';
import { validateLedger } from '../domain/ledger.js';
import { validateImportantDays } from '../domain/important-days.js';
import { validateLife, lifeDefaults } from '../domain/life-state.js';
import { objectiveDefaults, validateObjectives } from '../domain/objectives.js';
export const STORAGE_KEY = 'maolingrixu.state.v1';
export const SCHEMA_VERSION = 6;
export const emptyState = () => ({
  schemaVersion: SCHEMA_VERSION, settings: settingsFields({}), term: null, courseSchedule: null, courses: [], plans: [], memos: [], decisions: [], ledger: validateLedger(), importantDays: [], life: lifeDefaults(), objectives: objectiveDefaults()
});
const stamp = n => Number.isSafeInteger(n) && n >= 0;
function rows(items, prefix, fields) {
  assert(Array.isArray(items) && items.length <= 10000, '数据列表无效或超过 10000 条');
  const seen = new Set();
  return items.map(item => {
    assert(item && typeof item.id === 'string' && item.id.startsWith(prefix) && item.id.length <= 100
      && !seen.has(item.id), '记录 ID 无效或重复');
    seen.add(item.id);
    assert(stamp(item.createdAt) && stamp(item.updatedAt), '记录时间戳无效');
    const row = { id: item.id, ...fields(item), createdAt: item.createdAt, updatedAt: item.updatedAt };
    if (prefix === 'pl_') {
      assert(item.completedAt == null || stamp(item.completedAt), '完成时间无效');
      row.completedAt = row.status === 'done' ? (item.completedAt ?? item.updatedAt) : null;
    }
    return row;
  });
}
export function validateState(raw) {
  assert(raw && [1, 2, 3, 4, 5, 6].includes(raw.schemaVersion), '数据版本不支持');
  assert(Array.isArray(raw.decisions) && raw.decisions.length <= 20, '裁决历史无效');
  // History is validated separately; imported decisions cannot contain executable undo snapshots.
  const decisions = raw.decisions.map(d => {
    assert(d && typeof d.id === 'string' && d.id.startsWith('de_') && stamp(d.createdAt)
      && typeof d.contextHash === 'string' && typeof d.model === 'string'
      && d.result && typeof d.result === 'object' && !Array.isArray(d.result), '裁决记录无效');
    assert(d.appliedAt == null || stamp(d.appliedAt), '裁决应用时间无效');
    const parsed = normalizeResult(d.result);
    assert(parsed.rejected.length === 0, '裁决包含非法时间建议');
    return { id: d.id, createdAt: d.createdAt, contextHash: d.contextHash, model: d.model,
      result: parsed.result, appliedAt: d.appliedAt ?? null };
  });
  assert(new Set(decisions.map(d => d.id)).size === decisions.length, '裁决 ID 重复');
  const term = raw.term == null ? null : termFields(raw.term);
  const courseSchedule = validateCourseSchedule(raw.courseSchedule ?? null);
  const courses = rows(raw.courses ?? [], 'co_', c => courseFields(c, term, courseSchedule));
  assert(courses.length <= 200, '课程不能超过 200 门');
  assert(!courses.length || term, '课程需要先设置学期');
  const objectives = validateObjectives(raw.objectives);
  const plans = rows(raw.plans, 'pl_', planFields);
  const goals = new Set(plans.filter(plan => plan.dailyMin != null).map(plan => plan.id));
  // 旧版删除目标会留下孤立执行项，读取时保留为可操作的独立计划。
  for (const plan of plans) if (plan.sourceGoalId && !goals.has(plan.sourceGoalId)) {
    plan.rewardSourceId ??= plan.sourceGoalId;
    plan.rewardDaily = true;
    delete plan.sourceGoalId;
    delete plan.goalDurationMin;
  }
  for (const p of plans) {
    if (p.sourceGoalId) {
      const parent = plans.find(g => g.id === p.sourceGoalId);
      if (parent?.objectiveRef) {
        assert(!p.objectiveRef || JSON.stringify(p.objectiveRef) === JSON.stringify(parent.objectiveRef), '每日定量任务与执行项的目标归属必须一致');
        p.objectiveRef = { ...parent.objectiveRef };
      } else assert(!p.objectiveRef, '每日执行项需从每日定量任务设置目标归属');
    }
    if (p.objectiveRef) {
      const g = objectives.goals.find(g => g.id === p.objectiveRef.goalId);
      assert(g?.children.some(c => c.id === p.objectiveRef.childId), '计划关联的目标或小目标不存在');
    }
  }
  return { schemaVersion: SCHEMA_VERSION, settings: settingsFields(raw.settings), term, courseSchedule, courses,
    plans, memos: rows(raw.memos, 'me_', memoFields), decisions, ledger: validateLedger(raw.ledger), importantDays: validateImportantDays(raw.importantDays ?? []), life: validateLife(raw.life), objectives };
}
export function parseBackup(json) {
  assert(typeof json === 'string' && json.length <= 5_000_000, '备份超过 5 MB 或格式无效');
  let raw;
  try { raw = JSON.parse(json); } catch { assert(false, '备份不是有效 JSON'); }
  // A backup never chooses the provider. This also accepts older exports with HTTP endpoints.
  if (raw?.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)) {
    raw.settings = { ...raw.settings, apiKey: '', apiBaseUrl: '', model: '' };
  }
  return validateState(raw);
}
export function exportBackup(state) {
  const clean = validateState(state);
  Object.assign(clean.settings, { apiKey: '', apiBaseUrl: '', model: '' });
  const json = JSON.stringify(clean, null, 2);
  assert(json.length <= 5_000_000, '完整备份超过 5 MB，请先保留本机数据并联系维护者处理历史归档；没有删除任何记录');
  return json;
}
export function createStorage(getStorage = () => globalThis.localStorage) {
  return {
    load() {
      try {
        const json = getStorage().getItem(STORAGE_KEY);
        return { state: json === null ? emptyState() : validateState(JSON.parse(json)), error: null };
      } catch { return { state: emptyState(), error: '本地数据无法读取；原始数据未覆盖，请先检查或恢复备份。' }; }
    },
    save(state) {
      try {
        const storage = getStorage(), previous = storage.getItem(STORAGE_KEY);
        let previousVersion;
        try { previousVersion = previous && JSON.parse(previous).schemaVersion; } catch { /* Explicit recovery is guarded by the store. */ }
        if ([1, 2].includes(previousVersion)) {
          storage.setItem(STORAGE_KEY + '.before-v3', previous);
          assert(storage.getItem(STORAGE_KEY + '.before-v3') === previous, '升级前备份保存失败');
        }
        if ([1, 2, 3].includes(previousVersion)) {
          storage.setItem(STORAGE_KEY + '.before-v4', previous);
          assert(storage.getItem(STORAGE_KEY + '.before-v4') === previous, '升级前备份保存失败');
        }
        if ([1, 2, 3, 4].includes(previousVersion)) {
          storage.setItem(STORAGE_KEY + '.before-v5', previous);
          assert(storage.getItem(STORAGE_KEY + '.before-v5') === previous, '升级前备份保存失败');
        }
        if ([1, 2, 3, 4, 5].includes(previousVersion)) {
          storage.setItem(STORAGE_KEY + '.before-v6', previous);
          assert(storage.getItem(STORAGE_KEY + '.before-v6') === previous, '升级前备份保存失败');
        }
        storage.setItem(STORAGE_KEY, JSON.stringify(state)); return null;
      }
      catch { return '无法保存到本机，当前修改仅在内存中；请导出备份后重试。'; }
    }
  };
}
