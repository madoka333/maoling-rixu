import { tr } from '../i18n/index.js';
import { localDate } from '../core/date.js';
import { id } from '../core/id.js';
import { effortContext } from './objectives.js';
import { currentReward, planRewardDate } from './rewards.js';
import { planReceipts } from './completions.js';

// Ordinary plans can be checked off in place. Keep an explicit step for awards,
// effort entries and any future occurrence, even when opened from the plan list.
export function completionDraft(state, plan, requestedDate, today = localDate()) {
  const date = planRewardDate(plan, requestedDate || today) || plan.date || today;
  const wish = currentReward(state.life);
  const rewardId = state.life.enabled && wish?.status === 'active' ? wish.id : null;
  const effortRef = effortContext(state, plan, date)?.ref ?? null;
  return {
    type: 'plan-complete', planId: plan.id, planTitle: plan.title,
    date, rewardId, effortRef, requestId: id('pc'),
    future: date > today,
    needsConfirmation: Boolean(rewardId || effortRef || date > today)
  };
}

export function completionUnits(value) {
  const raw = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw Error(tr('请输入 0–100000 分，最多两位小数'));
  const [whole, fraction = ''] = raw.split('.');
  const units = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(units) || units > 10_000_000) throw Error(tr('本次积分不能超过 100000 分'));
  return units;
}

// Pin undo to this occurrence and receipt. A later round on the same plan
// must never be withdrawn by an old toast.
export function commitCompletion(app, draft, units = 0, effort = null) {
  const { planId, date, requestId, rewardId } = draft;
  const currentReceipt = () => {
    const state = app.store.getState();
    const plan = state.plans.find(p => p.id === planId);
    return plan && planReceipts(state.life, plan, date).find(row => row.active && row.eventId === requestId);
  };
  app.plans.setDone(planId, true, date, { units, rewardId, requestId, effort });
  const receipt = currentReceipt();
  return {
    units: receipt?.units ?? 0,
    undo: () => {
      if (!receipt || currentReceipt()?.id !== receipt.id) throw Error(tr('这次完成记录已变化，保留最新状态'));
      app.plans.setDone(planId, false, date);
    }
  };
}
