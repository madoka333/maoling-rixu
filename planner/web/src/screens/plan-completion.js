import { sheet, btn, esc } from '../ui/components.js';
import { effortFields } from './objectives.js';
import { currentReward } from '../domain/rewards.js';

export function renderPlanCompletion({ state, ui }) {
  const draft = ui.sheet, wish = currentReward(state.life);
  const available = state.life.enabled && wish?.status === 'active';
  const reason = !state.life.enabled ? '心愿功能未开启' : !wish ? '还没有当前心愿' : wish.status === 'paused' ? '当前心愿已暂停' : '当前心愿已达成或实现';
  return sheet({ title: '完成计划', sub: 'COMPLETE / 本次奖励',
    body: '<form id="plan-completion-form" class="form-stack" data-form="plan-complete" novalidate>' +
      '<div class="plan-completion-task"><span class="eyebrow">本次完成</span><h3>' + esc(draft.planTitle) + '</h3><p>' + esc(draft.date) + '</p></div>' +
      (available ? '<p class="form-hint">积分归入当前心愿：<b>' + esc(wish.title) + '</b>。每次完成独立填写，不使用预先绑定或时间加成。</p>' : '<p class="plan-completion-note">' + reason + '，仍可完成计划；本次记 0 分，不会以后补发。 <button type="button" class="btn btn-ghost btn-sm" data-nav="rewards">前往心愿设置</button></p>') +
      '<label class="field"><span class="field-label">本次增加心愿值 <span class="hint">积分</span></span><input class="input" id="plan-completion-points" name="points" type="number" min="0" max="100000" step="0.01" inputmode="decimal" value="0"' + (available ? '' : ' disabled') + '></label>' +
      (available ? '<div class="choice-row">' + [0, 5, 10, 20].map(n => btn(n + ' 分', { action: 'plan-completion-points', size: 'sm', extra: 'data-value="' + n + '"' })).join('') + '</div><p class="form-hint">可填 0–100000 分，最多两位小数。填 0 不增加心愿积分；关联目标的新增投入按下方填写记录。取消不会改变计划。</p>' : '') +
      effortFields(state, state.plans.find(p => p.id === draft.planId), draft.date, true) +
      '<div class="form-error" data-completion-error role="alert"></div></form>',
    footer: btn('取消', { action: 'close-sheet' }) + '<button type="submit" form="plan-completion-form" class="btn btn-primary">确认完成</button>'
  });
}
