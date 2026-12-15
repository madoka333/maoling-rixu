import { tr } from '../i18n/index.js';
import { withinBackupLimit } from './backup-size.js';
import { protectSettings, withoutProvider } from './credentials.js';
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
function rows(items, prefix, fields, unchanged = null) {
  assert(Array.isArray(items) && items.length <= 10000, tr('数据列表无效或超过 10000 条'));
  const seen = new Set();
  const result = items.map(item => {
    assert(item && typeof item.id === 'string' && item.id.startsWith(prefix) && item.id.length <= 100
      && !seen.has(item.id), tr('记录 ID 无效或重复'));
    seen.add(item.id);
    if (unchanged?.has(item)) return item;
    assert(stamp(item.createdAt) && stamp(item.updatedAt), tr('记录时间戳无效'));
    const row = { id: item.id, ...fields(item), createdAt: item.createdAt, updatedAt: item.updatedAt };
    if (prefix === 'pl_') {
      assert(item.completedAt == null || stamp(item.completedAt), tr('完成时间无效'));
      row.completedAt = row.status === 'done' ? (item.completedAt ?? item.updatedAt) : null;
    }
    return row;
  });
  assert(seen.size === items.length, tr('数据列表无效或超过 10000 条'));
  return result;
}

// Only the store can supply a previous snapshot. Imports always validate all
// rows. Reuse by object identity, never by an ID coming from the caller.
export function validateMemos(items, previous = null) {
  return rows(items, 'me_', memoFields, previous && new Set(previous));
}

export function validateState(raw) {
  assert(raw && [1, 2, 3, 4, 5, 6].includes(raw.schemaVersion), tr('数据版本不支持'));
  assert(Array.isArray(raw.decisions) && raw.decisions.length <= 20, tr('建议历史无效'));
  // History is validated separately; imported decisions cannot contain executable undo snapshots.
  const decisions = raw.decisions.map(d => {
    assert(d && typeof d.id === 'string' && d.id.startsWith('de_') && stamp(d.createdAt)
      && typeof d.contextHash === 'string' && typeof d.model === 'string'
      && d.result && typeof d.result === 'object' && !Array.isArray(d.result), tr('建议记录无效'));
    assert(d.appliedAt == null || stamp(d.appliedAt), tr('建议应用时间无效'));
    const parsed = normalizeResult(d.result);
    assert(parsed.rejected.length === 0, tr('建议包含非法时间建议'));
    return { id: d.id, createdAt: d.createdAt, contextHash: d.contextHash, model: d.model,
      result: parsed.result, appliedAt: d.appliedAt ?? null };
  });
  assert(new Set(decisions.map(d => d.id)).size === decisions.length, tr('建议 ID 重复'));
  const term = raw.term == null ? null : termFields(raw.term);
  const courseSchedule = validateCourseSchedule(raw.courseSchedule ?? null);
  const courses = rows(raw.courses ?? [], 'co_', c => courseFields(c, term, courseSchedule));
  assert(courses.length <= 200, tr('课程不能超过 200 门'));
  assert(!courses.length || term, tr('课程需要先设置学期'));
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
        assert(!p.objectiveRef || JSON.stringify(p.objectiveRef) === JSON.stringify(parent.objectiveRef), tr('每日定量任务与执行项的目标归属必须一致'));
        p.objectiveRef = { ...parent.objectiveRef };
      } else assert(!p.objectiveRef, tr('每日执行项需从每日定量任务设置目标归属'));
    }
    if (p.objectiveRef) {
      const g = objectives.goals.find(g => g.id === p.objectiveRef.goalId);
      assert(g?.children.some(c => c.id === p.objectiveRef.childId), tr('计划关联的目标或小目标不存在'));
    }
  }
  return { schemaVersion: SCHEMA_VERSION, settings: settingsFields(raw.settings), term, courseSchedule, courses,
    plans, memos: validateMemos(raw.memos), decisions, ledger: validateLedger(raw.ledger), importantDays: validateImportantDays(raw.importantDays ?? []), life: validateLife(raw.life), objectives };
}
export function parseBackup(json) {
  assert(withinBackupLimit(json), tr('备份超过 5 MB 或格式无效'));
  let raw;
  try { raw = JSON.parse(json.replace(/^\uFEFF/, '')); } catch { assert(false, tr('备份不是有效 JSON')); }
  assert(raw?.platform !== 'maoling-rixu/windows', tr('请选择 Android 或浏览器备份。Windows 备份请在桌面版恢复。'));
  // A backup never chooses the provider. This also accepts older exports with HTTP endpoints.
  if (raw?.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)) {
    raw.settings = withoutProvider(raw.settings);
  }
  return validateState(raw);
}
// The user's content is preserved. Provider metadata does not travel with it.
export function backupContents(source) {
  const clean = { ...source, settings: withoutProvider(source.settings) };
  if (Array.isArray(clean.decisions)) {
    clean.decisions = clean.decisions.map(record => ({ ...record, model: '' }));
  }
  return clean;
}

export function encodeBackup(clean) {
  const pretty = JSON.stringify(clean, null, 2);
  if (withinBackupLimit(pretty)) return pretty;
  const compact = JSON.stringify(clean);
  assert(withinBackupLimit(compact), tr('完整备份超过 5 MB，未删除或截断任何记录。请保留本机数据。'));
  return compact;
}

export function exportBackup(state) {
  return encodeBackup({ ...backupContents(validateState(state)), platform: 'maoling-rixu/mobile' });
}

export function createStorage(getStorage = () => globalThis.localStorage, host = globalThis) {
  return {
    load() {
      try {
        const json = getStorage().getItem(STORAGE_KEY);
        return { state: json === null ? emptyState() : validateState(JSON.parse(json)), error: null };
      } catch { return { state: emptyState(), error: tr('本地数据无法读取；原始数据未覆盖，请先检查或恢复备份。') }; }
    },
    save(state) {
      try {
        const settings = protectSettings(state.settings, host);
        const storage = getStorage();
        let previous;
        try { previous = JSON.parse(storage.getItem(STORAGE_KEY)); }
        catch (e) { if (!(e instanceof SyntaxError)) throw e; } // Only confirmed recovery replaces unreadable data.
        if ([1, 2, 3, 4, 5].includes(previous?.schemaVersion)) {
          const snapshot = JSON.stringify(backupContents(previous));
          for (let version = Math.max(3, previous.schemaVersion + 1); version <= SCHEMA_VERSION; version++) {
            const key = STORAGE_KEY + '.before-v' + version;
            storage.setItem(key, snapshot);
            assert(storage.getItem(key) === snapshot, tr('升级前备份保存失败'));
          }
        }
        storage.setItem(STORAGE_KEY, JSON.stringify({ ...state, settings }));
        return null;
      }
      catch { return tr('无法保存到本机，当前修改仅在内存中；请导出备份后重试。'); }
    }
  };
}
