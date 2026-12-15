import { tr } from '../i18n/index.js';
import { sheet, btn, esc } from '../ui/components.js';
import { effortFields } from './objectives.js';
import { currentReward } from '../domain/rewards.js';

export function renderPlanCompletion({ state, ui }) {
  const draft = ui.sheet, wish = currentReward(state.life);
  const available = state.life.enabled && wish?.status === 'active';
  const reason = !state.life.enabled ? tr('心愿功能未开启') : !wish ? tr('还没有当前心愿') : wish.status === 'paused' ? tr('当前心愿已暂停') : tr('当前心愿已达成或实现');
  return sheet({ title: draft.future ? tr('提前完成计划？') : tr('完成计划'), sub: available ? tr('本次奖励') : draft.effortRef ? tr('目标投入') : tr('确认日期'),
    body: '<form id="plan-completion-form" class="form-stack" data-form="plan-complete" novalidate>' +
      '<div class="plan-completion-task"><span class="eyebrow">' + tr('本次完成') + '</span><h3>' + esc(draft.planTitle) + '</h3><p>' + esc(draft.date) + '</p></div>' +
      (draft.future ? '<p class="form-hint">' + tr('这是未来的安排。确认后会记为 {0} 已完成。', esc(draft.date)) + '</p>' : '') +
      (available ? '<p class="form-hint">' + tr('积分归入「') + '<b>' + esc(wish.title) + '</b>' + tr('」，每次单独填写。') + '</p>' +
        '<label class="field"><span class="field-label">' + tr('本次增加心愿值') + ' <span class="hint">' + tr('积分') + '</span></span><input class="input" id="plan-completion-points" name="points" type="number" min="0" max="100000" step="0.01" inputmode="decimal" value="0"></label>' +
        '<div class="choice-row">' + [0, 5, 10, 20].map(n => btn(n + ' ' + tr('分'), { action: 'plan-completion-points', size: 'sm', extra: 'data-value="' + n + '"' })).join('') + '</div>' +
        '<p class="form-hint">' + tr('填 0 只完成计划。最多 100000 分，可保留两位小数。') + '</p>'
        : state.life.enabled ? '<p class="plan-completion-note">' + reason + tr('，本次不加分。') + '</p>' : '') +
      effortFields(state, state.plans.find(p => p.id === draft.planId), draft.date, true) +
      '<div class="form-error" data-completion-error role="alert"></div></form>',
    footer: btn(tr('取消'), { action: 'close-sheet' }) + '<button type="submit" form="plan-completion-form" class="btn btn-primary">' + tr('确认完成') + '</button>'
  });
}
