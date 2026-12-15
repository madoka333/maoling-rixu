import { tr } from '../i18n/index.js';
import { assert, text } from '../core/errors.js';
import { validDate, validTime } from '../core/date.js';
import { resolveRewardId, rewardBalance } from './life-identity.js';

export const lifeDefaults = () => ({ modelVersion: 2, enabled: false, primaryRewardId: null, rewards: [], policies: [], ruleSnapshots: [], completions: [], entries: [], routines: [], occurrences: [], steps: [], selectedStepId: null, haptics: true });
export const safeInt = (n, min = 0, max = 1_000_000_000) => Number.isSafeInteger(n) && n >= min && n <= max;
const ident = v => typeof v === 'string' && /^[A-Za-z0-9_:/.-]{1,180}$/.test(v);
const clock = v => v == null || validTime(v);
function rows(value, limit = 20000) {
  assert(Array.isArray(value) && value.length <= limit, tr('日常数据过多或格式无效'));
  assert(value.every(r => r && ident(r.id)) && new Set(value.map(r => r.id)).size === value.length, tr('日常记录 ID 无效或重复'));
  return structuredClone(value);
}
export function ruleFields(input) {
  assert(input && ident(input.rewardId), tr('请选择心愿'));
  assert(safeInt(input.baseUnits, 1, 10_000_000), tr('任务积分无效'));
  const mode = input.mode ?? 'none';
  assert(['none', 'deadline', 'window'].includes(mode), tr('奖励时间规则无效'));
  const start = input.start || null, end = input.end || null, early = input.early || null;
  assert(clock(start) && clock(end) && clock(early), tr('奖励钟点无效'));
  assert(mode === 'none' || end, tr('请填写奖励截止时间'));
  assert(mode !== 'window' || start, tr('请填写奖励窗口开始时间'));
  assert(mode !== 'deadline' || !early || early <= end, tr('提前奖励钟点不能晚于截止'));
  assert(input.anchorDate == null || validDate(input.anchorDate), tr('奖励发生日期无效'));
  return { rewardId: input.rewardId, baseUnits: input.baseUnits, mode, start, end, early, anchorDate: input.anchorDate ?? null };
}
export function routineFields(input) {
  const anchor = input.anchor;
  assert(validDate(anchor), tr('起始日期无效'));
  assert(clock(input.start || null) && clock(input.end || null), tr('日常时间无效'));
  assert(!input.end || input.start, tr('请先设置提醒时间'));
  assert(Array.isArray(input.items) && input.items.length > 0 && input.items.length <= 100, tr('每张表需要 1–100 个项目'));
  const items = input.items.map(item => {
    assert(ident(item.id), tr('日常项目 ID 无效'));
    const cadence = item.cadence ?? 'days', interval = item.interval ?? 1, weekdays = item.weekdays ?? [];
    assert(['days', 'weekdays'].includes(cadence), tr('项目周期无效'));
    assert(safeInt(interval, 1, 365), tr('周期应为 1–365 天'));
    assert(Array.isArray(weekdays) && weekdays.every(n => safeInt(n, 0, 6)) && (cadence !== 'weekdays' || weekdays.length), tr('请选择星期'));
    assert(item.pointsUnits == null || safeInt(item.pointsUnits, 0, 10_000_000), tr('日常积分无效'));
    return { id: item.id, title: text(item.title, 80, tr('项目名称')), note: text(item.note ?? '', 500, tr('项目说明'), true), cadence, interval, weekdays: [...new Set(weekdays)].sort(), ...(item.pointsUnits == null ? {} : { pointsUnits: item.pointsUnits }) };
  });
  assert(new Set(items.map(i => i.id)).size === items.length, tr('项目 ID 重复'));
  return { title: text(input.title, 80, tr('表名')), anchor, start: input.start || null, end: input.end || null,
    strict: input.strict === true, active: input.active !== false, items };
}
export function validateLife(raw) {
  if (raw == null) return lifeDefaults();
  assert(typeof raw === 'object' && typeof raw.enabled === 'boolean', tr('日常设置无效'));
  const s = { ...lifeDefaults(), ...structuredClone(raw) };
  assert(raw.modelVersion == null || raw.modelVersion === 2, tr('心愿数据版本不支持'));
  for (const key of ['rewards', 'policies', 'ruleSnapshots', 'completions', 'entries', 'routines', 'occurrences', 'steps']) s[key] = rows(s[key], ['rewards', 'routines', 'steps'].includes(key) ? 200 : 20000);
  for (const r of s.rewards) {
    r.title = text(r.title, 80, tr('心愿名称')); r.note = text(r.note ?? '', 1000, tr('心愿说明'), true);
    assert(['buy', 'do'].includes(r.kind) && ['active', 'paused', 'achieved', 'claimed', 'archived'].includes(r.status), tr('心愿状态无效'));
    assert(safeInt(r.targetUnits, 1) && safeInt(r.createdAt, 0, Number.MAX_SAFE_INTEGER), tr('心愿目标值无效'));
    assert(r.amount == null || safeInt(r.amount), tr('参考金额无效'));
    assert(r.conversionRate == null || safeInt(r.conversionRate, 1, 100000), tr('积分换算率无效'));
    assert(typeof r.currency === 'string' && /^[A-Z]{3}$/.test(r.currency), tr('币种无效'));
    assert(r.mergedInto == null || ident(r.mergedInto), tr('合并心愿 ID 无效'));
    for (const key of ['claimedAt', 'achievedAt', 'celebratedAt']) assert(r[key] == null || safeInt(r[key], 0, Number.MAX_SAFE_INTEGER), tr('心愿记录时间无效'));
  }
  const rewardIds = new Set(s.rewards.map(r => r.id));
  if (raw.modelVersion == null) {
    for (const r of s.routines) for (const item of r.items ?? []) if (item.pointsUnits == null) {
      item.pointsUnits = s.policies.find(p => p.kind === 'routine' && p.sourceId === item.id)?.rule?.baseUnits ?? 0;
    }
    // All unredeemed balances are combined, without rewriting historical ledger facts.
    const open = s.rewards.filter(r => r.status !== 'claimed' && r.claimedAt == null);
    const selected = open.find(r => r.id === s.primaryRewardId) ?? open.find(r => r.status === 'active') ?? open[0];
    if (selected) {
      for (const r of open) if (r.id !== selected.id) { r.status = 'archived'; r.mergedInto = selected.id; }
      s.primaryRewardId = selected.id;
      selected.status = rewardBalance(s, selected.id) >= selected.targetUnits ? 'achieved' : 'active';
      if (selected.status === 'achieved') selected.achievedAt ??= selected.createdAt;
    }
    s.modelVersion = 2;
  }
  for (const r of s.rewards) if (r.mergedInto) {
    assert(rewardIds.has(r.mergedInto) && r.id !== r.mergedInto && resolveRewardId(s, r.id), tr('合并心愿关联无效'));
    assert(r.status === 'archived' && r.claimedAt == null, tr('已实现心愿不能合并'));
  }
  assert(s.rewards.filter(r => !r.mergedInto && ['active', 'paused', 'achieved'].includes(r.status)).length <= 1, tr('只能有一个当前心愿'));
  const open = s.rewards.find(r => !r.mergedInto && ['active', 'paused', 'achieved'].includes(r.status));
  assert(!open || open.id === s.primaryRewardId, tr('当前心愿关联不一致'));
  for (const snapshot of s.ruleSnapshots) if (snapshot.rule) { snapshot.rule = ruleFields(snapshot.rule); assert(rewardIds.has(snapshot.rule.rewardId), tr('奖励快照心愿缺失')); }
  assert(s.primaryRewardId == null || rewardIds.has(s.primaryRewardId), tr('主心愿已不存在'));
  for (const p of s.policies) {
    assert(['plan', 'routine'].includes(p.kind) && ident(p.sourceId), tr('奖励来源无效'));
    p.rule = ruleFields(p.rule); assert(rewardIds.has(p.rule.rewardId), tr('奖励心愿缺失'));
  }
  assert(new Set(s.policies.map(p => p.kind + ':' + p.sourceId)).size === s.policies.length, tr('奖励绑定重复'));
  for (const r of s.routines) Object.assign(r, routineFields(r));
  assert(new Set(s.routines.flatMap(r => r.items.map(i => i.id))).size === s.routines.reduce((n, r) => n + r.items.length, 0), tr('跨表项目 ID 重复'));
  for (const c of s.completions) {
    assert(ident(c.sourceId) && ['plan', 'routine', 'step'].includes(c.kind) && (c.date == null || validDate(c.date)), tr('完成来源无效'));
    assert(c.kind === 'step' ? validDate(c.date) && ident(c.eventId) && c.id === `step:${c.sourceId}:${c.eventId}` : c.kind === 'plan' && c.eventId != null ? typeof c.eventId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(c.eventId) && c.id === `plan:${c.sourceId}:${c.date ?? 'once'}:${c.eventId}` : c.id === `${c.kind}:${c.sourceId}:${c.date ?? 'once'}`, tr('完成记录身份不匹配'));
    assert(typeof c.active === 'boolean' && safeInt(c.units) && safeInt(c.recordedAt, 0, Number.MAX_SAFE_INTEGER), tr('完成记录无效'));
    if (c.rule) { c.rule = ruleFields(c.rule); assert(rewardIds.has(c.rule.rewardId), tr('历史心愿缺失')); }
    else assert(c.units === 0, tr('没有奖励规则的完成记录不能获得积分'));
  }
  const activePlans = new Set();
  for (const c of s.completions.filter(c => c.kind === 'plan' && c.active)) {
    const key = `${c.sourceId}:${c.date ?? 'once'}`;
    assert(!activePlans.has(key), tr('同一计划发生项不能重复结算')); activePlans.add(key);
  }
  for (const r of s.rewards) if (!r.mergedInto && ['active', 'achieved'].includes(r.status)) {
    const achieved = rewardBalance(s, r.id) >= r.targetUnits;
    if (achieved && r.status === 'active') { r.status = 'achieved'; r.achievedAt ??= r.createdAt; delete r.celebratedAt; }
    if (!achieved && r.status === 'achieved') { r.status = 'active'; delete r.achievedAt; delete r.celebratedAt; }
  }
  const completions = new Map(s.completions.map(c => [c.id, c]));
  for (const e of s.entries) {
    assert(completions.has(e.completionId) && rewardIds.has(e.rewardId) && safeInt(Math.abs(e.units)), tr('奖励流水关联或金额无效'));
    assert(Number.isSafeInteger(e.units) && safeInt(e.at, 0, Number.MAX_SAFE_INTEGER), tr('奖励流水无效'));
    assert(completions.get(e.completionId).rule?.rewardId === e.rewardId, tr('奖励流水心愿不匹配'));
  }
  const totals = new Map();
  for (const e of s.entries) totals.set(e.completionId, (totals.get(e.completionId) ?? 0) + e.units);
  for (const c of s.completions) {
    const total = totals.get(c.id) ?? 0;
    assert(total === (c.active ? c.units : 0), tr('奖励流水与完成状态不一致'));
  }
  for (const o of s.occurrences) {
    assert(ident(o.routineId) && validDate(o.date) && Array.isArray(o.items) && o.items.length <= 100, tr('日常发生项无效'));
    assert(safeInt(o.startAt, 0, Number.MAX_SAFE_INTEGER) && safeInt(o.endAt, o.startAt, Number.MAX_SAFE_INTEGER), tr('日常窗口无效'));
    assert(typeof o.strict === 'boolean' && typeof o.title === 'string', tr('日常快照无效'));
    assert(o.id === `${o.routineId}:${o.date}`, tr('日常发生项身份不匹配'));
    assert(new Set(o.items.map(i => i.id)).size === o.items.length, tr('日常项目重复'));
    for (const i of o.items) {
      assert(ident(i.id) && typeof i.title === 'string' && ['todo', 'done', 'skipped'].includes(i.status), tr('日常项目无效'));
      if (i.rule) { i.rule = ruleFields(i.rule); assert(rewardIds.has(i.rule.rewardId), tr('日常奖励心愿缺失')); }
      assert(i.pointsUnits == null || safeInt(i.pointsUnits, 0, 10_000_000), tr('日常快照积分无效'));
    }
  }
  assert(typeof s.haptics === 'boolean', tr('触感设置无效'));
  for (const step of s.steps) {
    step.title = text(step.title, 80, tr('小步目标'));
    assert(safeInt(step.pointsUnits, 0, 10_000_000), tr('小步积分无效'));
    assert(step.dailyLimit == null || safeInt(step.dailyLimit, 1, 100000), tr('每日上限无效'));
    assert(typeof step.active === 'boolean' && safeInt(step.createdAt, 0, Number.MAX_SAFE_INTEGER) && safeInt(step.updatedAt, 0, Number.MAX_SAFE_INTEGER), tr('小步设置无效'));
  }
  assert(s.selectedStepId == null || s.steps.some(step => step.id === s.selectedStepId), tr('当前小步不存在'));
  return s;
}
