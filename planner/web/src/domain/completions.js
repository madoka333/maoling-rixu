import { tr } from '../i18n/index.js';
import { addEffortToState } from './objectives.js';
import { assert } from '../core/errors.js';
import { id } from '../core/id.js';
import { currentReward, completionKey, planRewardSource, planRewardDate, refreshAchievement } from './rewards.js';
import { resolveRewardId } from './life-identity.js';

export function planReceipts(life, plan, date) {
  const source = planRewardSource(plan), day = planRewardDate(plan, date);
  return life.completions.filter(c => c.kind === 'plan' && c.sourceId === source && c.date === day);
}
// Only explicit confirmation creates a new award. Legacy policies/snapshots are never consulted.
export function settlePlan(state, plan, done, date, now, award = null) {
  const life = state.life, rows = planReceipts(life, plan, date);
  const sourceId = planRewardSource(plan), occurrenceDate = planRewardDate(plan, date);
  const token = award?.requestId;
  const key = token ? completionKey('plan', sourceId, occurrenceDate) + ':' + token : null;
  const retried = key && rows.find(c => c.id === key);
  if (done && retried) { assert(retried.active, tr('这次确认已撤销，请重新打开完成弹窗')); return retried; }
  const active = rows.find(c => c.active);
  if (!done) {
    if (!active) return;
    active.active = false;
    if (active.units) life.entries.push({ id: id('re'), completionId: active.id, rewardId: active.rule.rewardId, units: -active.units, at: now });
    if (active.rule) refreshAchievement(life, life.rewards.find(r => r.id === resolveRewardId(life, active.rule.rewardId)), now);
    return active;
  }
  if (active) return active; // Parent/child, double submit and repeated confirmations share one occurrence.
  const units = award?.units ?? 0;
  assert(Number.isSafeInteger(units) && units >= 0 && units <= 10_000_000, tr('本次积分应为 0–100000 分，最多两位小数'));
  assert(token == null || typeof token === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(token), tr('确认标识无效'));
  const reward = currentReward(life);
  if (units) {
    assert(life.enabled && reward?.status === 'active', tr('当前心愿不可加分，请填 0 分仅完成计划，或先设置、恢复心愿'));
    assert(award.rewardId === reward.id, tr('当前心愿已变化，请重新确认积分归属'));
  }
  const eventId = token ?? id('pc');
  const rule = units ? { rewardId: reward.id, baseUnits: units, mode: 'none', start: null, end: null, early: null, anchorDate: null } : null;
  const c = { id: completionKey('plan', sourceId, occurrenceDate) + ':' + eventId, kind: 'plan', sourceId, date: occurrenceDate,
    eventId, title: plan.title, active: true, rule, units, recordedAt: now };
  if (award?.effort != null) {
    assert(Number.isSafeInteger(award.effort.units) && award.effort.units >= 0, tr('本次投入应为非负整数'));
    if (award.effort.units > 0) addEffortToState(state, plan, date, { ...award.effort, requestId: 'done_' + eventId }, now);
  }
  life.completions.push(c);
  if (units) { life.entries.push({ id: id('re'), completionId: c.id, rewardId: reward.id, units, at: now }); refreshAchievement(life, reward, now); }
  return c;
}
export const completionRequiresPersist = state => state.life.enabled || state.life.completions.length > 0 || state.life.policies.length > 0;
