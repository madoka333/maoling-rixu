import { tr } from '../i18n/index.js';
import { assert, text } from '../core/errors.js';
import { id } from '../core/id.js';
import { localDate, addDays } from '../core/date.js';
import { ruleFields, safeInt } from './life-state.js';
import { currentWish, resolveRewardId, rewardBalance } from './life-identity.js';

export const currentReward = currentWish;
export const rewardTotal = rewardBalance;
export const completionKey = (kind, sourceId, date) => `${kind}:${sourceId}:${date ?? 'once'}`;
export const planRewardSource = p => p.rewardSourceId ?? p.sourceGoalId ?? p.id;
export const planRewardDate = (p, date) => p.sourceGoalId || p.rewardDaily ? p.date : p.dailyMin != null || (p.repeat ?? 'none') !== 'none' ? date : null;
export function score(rule, date, now, backfill = false) {
  if (!rule || rule.mode === 'none') return rule?.baseUnits ?? 0;
  date = rule.anchorDate ?? date;
  const at = (day, time) => +new Date(`${day}T${time}:00`);
  const start = rule.mode === 'window' ? at(date, rule.start) : null;
  const end = at(rule.mode === 'window' && rule.end < rule.start ? addDays(date, 1) : date, rule.end);
  assert(start == null || now >= start, tr('还没到奖励时间窗口，暂不能完成'));
  const inNightWindow = rule.mode === 'window' && start != null && now >= start && now <= end;
  const multiplier = now > end ? 50 : (!backfill || inNightWindow) && (rule.mode === 'window' || rule.early && now <= at(date, rule.early)) ? 150 : 100;
  return Math.floor(rule.baseUnits * multiplier / 100);
}
export function refreshAchievement(life, reward, now) {
  if (!reward || !['active', 'achieved'].includes(reward.status)) return;
  if (rewardTotal(life, reward.id) >= reward.targetUnits) {
    if (reward.status !== 'achieved') { reward.achievedAt = now; delete reward.celebratedAt; }
    reward.status = 'achieved';
  } else { reward.status = 'active'; delete reward.achievedAt; delete reward.celebratedAt; }
}
// Completion, points, reached-state and exact reversal share ONE durable transaction.
export function settle(life, { kind, sourceId, date = null, title, done, now, rule: snapshot, eventId }) {
  const key = kind === 'step' ? `step:${sourceId}:${eventId}` : completionKey(kind, sourceId, date);
  let c = life.completions.find(c => c.id === key);
  if (!c && !done || c && c.active === done) return c;
  if (!c) {
    const frozen = life.ruleSnapshots.find(s => s.id === key);
    let rule = life.enabled ? (snapshot !== undefined ? snapshot : frozen ? frozen.rule : life.policies.find(p => p.kind === kind && p.sourceId === sourceId)?.rule ?? null) : null;
    if (rule) {
      const reward = currentReward(life);
      assert(reward?.status === 'active', tr('心愿已达成或尚未设置，请先修改心愿或开启下一个心愿'));
      // Future awards always go to the sole current wish, not an old policy target.
      rule = { ...structuredClone(rule), rewardId: reward.id };
    }
    c = { id: key, kind, sourceId, date, title, active: false, rule,
      units: rule ? score(rule, date ?? localDate(new Date(now)), now, date != null && date !== localDate(new Date(now))) : 0,
      recordedAt: now, ...(kind === 'step' ? { eventId } : {}) };
    life.completions.push(c);
  } else if (done && c.units) {
    const reward = life.rewards.find(r => r.id === resolveRewardId(life, c.rule.rewardId));
    // Restoring an existing fact credits its original wish and original amount only.
    // A new wish must never receive this historical correction.
    assert(reward && reward.status !== 'paused', tr('这次奖励所属心愿已暂停，请先恢复心愿'));
  }
  c.active = done;
  if (c.units) life.entries.push({ id: id('re'), completionId: key, rewardId: c.rule.rewardId, units: done ? c.units : -c.units, at: now });
  if (c.rule) refreshAchievement(life, life.rewards.find(r => r.id === resolveRewardId(life, c.rule.rewardId)), now);
  return c;
}
export function createRewards(store, clock = Date.now) {
  const update = fn => store.update(s => fn(s.life, s), { requirePersist: true });
  return {
    freeze() { /* Old plan policies are retained for backup compatibility only. */ },
    enable(enabled) { update(l => { l.enabled = Boolean(enabled); }); },
    save(input, rewardId = null) {
      const title = text(input.title, 80, tr('心愿名称'));
      assert(safeInt(input.targetUnits, 1), tr('目标积分应大于 0，且不超过一千万分'));
      const current = currentReward(store.getState().life);
      const rid = rewardId ?? (current && ['active', 'paused', 'achieved'].includes(current.status) ? current.id : id('rw'));
      update(l => {
        let r = l.rewards.find(r => r.id === rid);
        assert(!r || r.id === l.primaryRewardId && !r.mergedInto && !['claimed', 'archived'].includes(r.status), tr('已实现的心愿保留在历史中，请开启下一个心愿'));
        assert(r || !l.rewards.some(r => !r.mergedInto && ['active', 'paused', 'achieved'].includes(r.status)), tr('只能有一个当前心愿'));
        const fields = { title, note: input.note ?? '', kind: input.kind ?? 'buy', targetUnits: input.targetUnits,
          amount: input.amount ?? null, currency: input.currency ?? 'CNY', conversionRate: input.conversionRate ?? 1 };
        if (r) { (r.changes ??= []).push({ at: clock(), before: r.targetUnits, after: input.targetUnits, beforeTitle: r.title, afterTitle: title }); Object.assign(r, fields); }
        else { r = { id: rid, ...fields, status: 'active', createdAt: clock() }; l.rewards.push(r); l.primaryRewardId = rid; }
        refreshAchievement(l, r, clock());
      });
      return rid;
    },
    claim() { update(l => { const r = currentReward(l); assert(r && r.status === 'achieved', tr('当前心愿尚未达成')); r.status = 'claimed'; r.claimedAt = clock(); }); },
    acknowledge() { update(l => { const r = currentReward(l); if (r?.status === 'achieved') r.celebratedAt = clock(); }); },
    status(rewardId, status) { update(l => {
      const r = l.rewards.find(r => r.id === rewardId); assert(r && !r.mergedInto, tr('心愿不存在'));
      assert(['active', 'paused', 'archived', 'claimed'].includes(status), tr('状态无效'));
      if (status === 'claimed') { assert(r.status === 'achieved' && rewardTotal(l, r.id) >= r.targetUnits, tr('还没达到目标')); r.claimedAt = clock(); }
      else if (status === 'archived') assert(r.status === 'claimed', tr('请先记录心愿实现'));
      else assert(r.id === l.primaryRewardId && !['claimed', 'archived'].includes(r.status), tr('历史心愿不能重新开启'));
      r.status = status; refreshAchievement(l, r, clock());
    }); },
    primary(rewardId) { assert(store.getState().life.primaryRewardId === rewardId, tr('只能保留一个当前心愿')); },
    bind(kind, sourceId, rule) { update((l, s) => {
      assert(['plan', 'routine'].includes(kind), tr('来源无效'));
      assert(kind === 'routine', tr('计划无需绑定，请在完成时填写本次积分'));
      assert(l.routines.some(r => r.items.some(i => i.id === sourceId)), tr('任务不存在'));
      const policyId = `${kind}:${sourceId}`; l.policies = l.policies.filter(p => p.id !== policyId);
      if (rule) {
        const reward = currentReward(l); assert(reward && ['active', 'achieved'].includes(reward.status), tr('请选择进行中的当前心愿'));
        const normalized = ruleFields({ ...rule, rewardId: reward.id, anchorDate: null });
        l.policies.push({ id: policyId, kind, sourceId, rule: normalized });
      }
      const templateItem = l.routines.flatMap(r => r.items).find(i => i.id === sourceId);
      templateItem.pointsUnits = rule?.baseUnits ?? 0;
      for (const o of l.occurrences.filter(o => o.date === localDate(new Date(clock())))) {
        const item = o.items.find(i => i.id === sourceId);
        if (item && item.status === 'todo' && !l.completions.some(c => c.id === completionKey('routine', sourceId, o.date))) { item.rule = l.policies.find(p => p.id === policyId)?.rule ?? null; item.pointsUnits = rule?.baseUnits ?? 0; }
      }
    }); }
  };
}
