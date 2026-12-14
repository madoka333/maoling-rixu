import { sheet, btn, esc } from '../ui/components.js';
import { effortFields } from './objectives.js';
import { currentReward } from '../domain/rewards.js';

export function renderPlanCompletion({ state, ui }) {
  const draft = ui.sheet, wish = currentReward(state.life);
  const available = state.life.enabled && wish?.status === 'active';
  const reason = !state.life.enabled ? '心愿功能未开启' : !wish ? '还没有当前心愿' : wish.status === 'paused' ? '当前心愿已暂停' : '当前心愿已达成或实现';
  return sheet({ title: draft.future ? '提前完成计划？' : '完成计划', sub: available ? '本次奖励' : draft.effortRef ? '目标投入' : '确认日期',
    body: '<form id="plan-completion-form" class="form-stack" data-form="plan-complete" novalidate>' +
      '<div class="plan-completion-task"><span class="eyebrow">本次完成</span><h3>' + esc(draft.planTitle) + '</h3><p>' + esc(draft.date) + '</p></div>' +
      (draft.future ? '<p class="form-hint">这是未来的安排。确认后会记为 ' + esc(draft.date) + ' 已完成。</p>' : '') +
      (available ? '<p class="form-hint">积分归入「<b>' + esc(wish.title) + '</b>」，每次单独填写。</p>' +
        '<label class="field"><span class="field-label">本次增加心愿值 <span class="hint">积分</span></span><input class="input" id="plan-completion-points" name="points" type="number" min="0" max="100000" step="0.01" inputmode="decimal" value="0"></label>' +
        '<div class="choice-row">' + [0, 5, 10, 20].map(n => btn(n + ' 分', { action: 'plan-completion-points', size: 'sm', extra: 'data-value="' + n + '"' })).join('') + '</div>' +
        '<p class="form-hint">填 0 只完成计划。最多 100000 分，可保留两位小数。</p>'
        : state.life.enabled ? '<p class="plan-completion-note">' + reason + '，本次不加分。</p>' : '') +
      effortFields(state, state.plans.find(p => p.id === draft.planId), draft.date, true) +
      '<div class="form-error" data-completion-error role="alert"></div></form>',
    footer: btn('取消', { action: 'close-sheet' }) + '<button type="submit" form="plan-completion-form" class="btn btn-primary">确认完成</button>'
  });
}
