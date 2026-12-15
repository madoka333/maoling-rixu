import { tr } from '../i18n/index.js';
import { validDate } from '../core/date.js';
import { itemEditor, points } from '../screens/life.js';
import { currentReward } from '../domain/rewards.js';

const MAX_POINTS = 100000;
const MAX_TARGET = 10000000;
const MAX_AMOUNT = 10000000;

/** 输入框里是积分，存储时转成 cent units；整数运算避免 0.1*100 的二进制误差。 */
function parseUnits(value, { allowZero = false, max = MAX_POINTS, label = tr('积分') } = {}) {
  const raw = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw Error(tr('请输入 {0}–{1} 的{2}，最多两位小数', allowZero ? '0' : '0.01', max, label));
  const [whole, fraction = ''] = raw.split('.');
  const number = Number(whole);
  if (!Number.isSafeInteger(number) || number > max) throw Error(tr('{0}不能超过 {1}', label, max));
  const units = number * 100 + Number(fraction.padEnd(2, '0'));
  if (!allowZero && units === 0) throw Error(tr('{0}应大于 0', label));
  if (!Number.isSafeInteger(units) || units < 0 || units > max * 100) throw Error(tr('{0}超出范围', label));
  return units;
}
function errorMessage(error) { return (error && error.message) || tr('操作失败，请重试'); }

export function createLifeController({ getApp, getState, ui, render, toast }) {
  const paint = (options = {}) => render({ preserveLifeForms: true, ...options });
  const current = () => currentReward(getState().life);
  const open = panel => { ui.lifePanel = panel; paint(); };
  const close = () => { ui.lifePanel = null; paint(); };
  const go = route => {
    ui.lifePanel = null;
    if (globalThis.location && 'hash' in globalThis.location) globalThis.location.hash = '#/' + route;
    else { ui.route = route; paint(); }
  };
  const panelWith = changes => {
    ui.lifePanel = { ...(ui.lifePanel ?? {}), ...changes };
    paint();
  };
  const toastError = error => toast(errorMessage(error));

  return {
    click(target) {
      const action = target?.dataset?.action;
      // 小步点按与撤销由 main 负责短反馈、去重和庆祝；这里必须让出。
      if (action === 'life-step-tap' || action === 'life-step-reverse') return false;
      if (typeof action !== 'string' || !action.startsWith('life-')) return false;
      const app = getApp(), state = getState(), life = state.life, id = target.dataset.id || '', value = target.dataset.value || '';
      try {
        if (action === 'life-enable') {
          app.rewards.enable(!life.enabled);
          paint();
          toast(life.enabled ? tr('心愿与日常已关闭，已有数据保留') : tr('心愿与日常已开启'));
        } else if (action === 'life-panel-close') {
          close();
        } else if (action === 'life-wish-edit') {
          const targetReward = id ? life.rewards.find(r => r.id === id && !r.mergedInto) : current();
          if (targetReward && ['claimed', 'archived'].includes(targetReward.status)) {
            ui.lifeStatsReward = targetReward.id; go('wish-stats');
          } else open({ type: 'wish-form', id: targetReward?.id ?? null });
        } else if (action === 'life-wish-new') {
          const reward = current();
          open({ type: 'wish-form', id: reward && !['claimed', 'archived'].includes(reward.status) ? reward.id : null });
        } else if (action === 'life-wish-bind' || action === 'life-bind') {
          open({ type: 'bind' });
        } else if (action === 'life-history' || action === 'life-wish-history') {
          open({ type: 'history' });
        } else if (action === 'life-wish-reminders' || action === 'life-reminders') {
          open({ type: 'remind' });
        } else if (action === 'life-wish-manage' || action === 'life-wish-list' || action === 'life-manage') {
          open({ type: 'manage' });
        } else if (action === 'life-wish-stats' || action === 'life-stats') {
          ui.lifeStatsReward = 'current'; go('wish-stats');
        } else if (action === 'life-history-stats') {
          ui.lifeStatsReward = id; ui.lifeStatsGroup = 'source'; ui.lifeStatsRange = 'all'; go('wish-stats');
        } else if (action === 'life-stat-source') {
          open({ ...(ui.lifePanel ?? {}), type: 'stat-source', key: target.dataset.key ?? id });
        } else if (action === 'life-wish-status' || action === 'life-wish-pause' || action === 'life-wish-resume' || action === 'life-wish-archive') {
          const status = action === 'life-wish-pause' ? 'paused' : action === 'life-wish-resume' ? 'active' : action === 'life-wish-archive' ? 'archived' : value;
          app.rewards.status(id, status);
          paint();
          toast(({ active: tr('心愿已继续'), paused: tr('心愿已暂停'), archived: tr('心愿已归档'), claimed: tr('心愿已收进历史') })[status] ?? tr('心愿状态已更新'));
        } else if (action === 'life-unbind') {
          app.rewards.bind(target.dataset.kind, target.dataset.source, null);
          paint();
          toast(tr('已解除日常奖励'));
        } else if (action === 'life-points') {
          const form = target.closest('form'), field = form?.querySelector('[name=base]');
          if (field) field.value = target.dataset.value || '10';
        } else if (action === 'life-calculate') {
          const form = target.closest('form');
          const amount = parseUnits(form.querySelector('[name=amount]')?.value, { allowZero: true, max: MAX_AMOUNT, label: tr('参考金额') });
          const rate = Number(form.querySelector('[name=conversionRate]')?.value || 1);
          if (!Number.isSafeInteger(rate) || rate < 1 || rate > 100000) throw Error(tr('换算率应为 1–100000 的整数'));
          const targetPoints = amount / 100 * rate;
          if (targetPoints <= 0 || targetPoints > MAX_TARGET) throw Error(tr('按参考金额算出的目标应不超过 10000000 积分'));
          const field = form.querySelector('[name=target]');
          if (field) field.value = targetPoints.toFixed(2);
        } else if (action.startsWith('life-editor-')) {
          const row = target.closest('[data-life-item]'), form = target.closest('form');
          const list = form?.querySelector('[data-life-items]');
          if (!list) return false;
          if (action === 'life-editor-add') list.insertAdjacentHTML('beforeend', itemEditor({}, list.children.length));
          else if (!row) return false;
          else if (action === 'life-editor-remove') row.remove();
          else if (action === 'life-editor-up' && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
          else if (action === 'life-editor-down' && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
          [...list.children].forEach((item, index) => { const legend = item.querySelector('legend'); if (legend) legend.textContent = tr('日常项目') + ' ' + (index + 1); });
        } else if (action === 'life-routine-edit') {
          open({ type: 'routine-form', id: id || null });
        } else if (action === 'life-routine-new') {
          open({ type: 'routine-form', id: null });
        } else if (action === 'life-routines-manage') {
          open({ type: 'routines' });
        } else if (action === 'life-routine-history') {
          open({ type: 'routine-date' });
        } else if (action === 'life-routine-active') {
          const routine = life.routines.find(r => r.id === id);
          app.routines.active(id, !routine?.active); paint();
        } else if (action === 'life-routine-delete') {
          if (!globalThis.confirm(tr('删除这张日常清单？已记录的日常与积分历史仍保留。'))) return true;
          app.routines.remove(id); ui.lifeEditRoutine = null; ui.lifePanel = { type: 'routines' }; paint(); toast(tr('日常清单已删除，历史保留'));
        } else if (action === 'life-table-up' || action === 'life-table-down') {
          app.routines.moveTable(id, action.endsWith('up') ? -1 : 1); paint();
        } else if (action === 'life-step-done' || action === 'life-step-skip' || action === 'life-step-undo') {
          if (!target.dataset.routine || !target.dataset.date) return false;
          const before = state.life.entries.reduce((n, e) => n + e.units, 0);
          app.routines.complete(target.dataset.routine, target.dataset.date, id, action.endsWith('done') ? 'done' : action.endsWith('skip') ? 'skipped' : 'todo');
          const delta = getState().life.entries.reduce((n, e) => n + e.units, 0) - before;
          paint();
          toast(delta ? (delta > 0 ? '+' : '') + points(delta) + ' ' + tr('分 · 已保存') : tr('日常已保存'));
        } else if (action === 'life-steps-manage' || action === 'life-step-manage') {
          const step = life.steps.find(s => s.id === life.selectedStepId);
          open({ type: 'steps', tabId: step?.id ?? life.steps[0]?.id ?? null, newForm: false });
        } else if (action === 'life-step-tab' || action === 'life-step-edit') {
          panelWith({ type: 'steps', tabId: id, newForm: false });
        } else if (action === 'life-step-new') {
          panelWith({ type: 'steps', tabId: null, newForm: true });
        } else if (action === 'life-step-select' || action === 'life-step-use') {
          app.steps.select(id);
          ui.lifePanel = null;
          paint();
          toast(tr('已切换当前小步'));
        } else if (action === 'life-step-active') {
          const step = life.steps.find(s => s.id === id);
          app.steps.active(id, !step?.active);
          panelWith({ type: 'steps' });
          toast(step?.active ? tr('小步已暂停') : tr('小步已启用'));
        } else if (action === 'life-step-remove') {
          app.steps.remove(id);
          const next = getState().life.steps.find(s => s.id === getState().life.selectedStepId);
          panelWith({ type: 'steps', tabId: next?.id ?? null, newForm: !next });
          toast(tr('小步模板已删除'));
        } else if (action === 'life-step-haptics' || action === 'life-haptics') {
          app.steps.haptics(!state.life.haptics);
          paint();
          toast(state.life.haptics ? tr('轻震动已关闭') : tr('轻震动已开启'));
        } else if (action === 'life-stat-group' || action === 'life-stat-range') {
          if (action === 'life-stat-group') ui.lifeStatsGroup = value; else ui.lifeStatsRange = value;
          paint();
        } else if (action === 'life-stat-reward') {
          ui.lifeStatsReward = value; paint();
        } else {
          // 未知的 life-* 动作（如庆祝、提醒权限）属于 main，不能在这里吞掉。
          return false;
        }
      } catch (e) { toastError(e); }
      return true;
    },

    submit(form) {
      const kind = form?.dataset?.form;
      if (!kind || !kind.startsWith('life-')) return false;
      const app = getApp(), life = getState().life;
      const data = new FormData(form);
      const values = Object.fromEntries(data);
      try {
        if (kind === 'life-wish') {
          const targetUnits = parseUnits(values.target ?? values.targetPoints ?? values.targetUnits, { max: MAX_TARGET, label: tr('目标积分') });
          const amountText = String(values.amount ?? '').trim();
          const amount = amountText ? parseUnits(amountText, { allowZero: true, max: MAX_AMOUNT, label: tr('参考金额') }) : null;
          const conversionRate = values.conversionRate == null || String(values.conversionRate).trim() === '' ? 1 : Number(values.conversionRate);
          if (!Number.isSafeInteger(conversionRate) || conversionRate < 1 || conversionRate > 100000) throw Error(tr('换算率应为 1–100000 的整数'));
          const fields = {
            title: String(values.title ?? '').trim(), targetUnits, note: String(values.note ?? ''),
            kind: values.kind === 'do' ? 'do' : 'buy', amount,
            currency: String(values.currency || 'CNY').trim().toUpperCase(), conversionRate
          };
          app.rewards.save(fields, form.dataset.id || null);
          ui.lifePanel = null;
          render();
          toast(tr('心愿已保存'));
        } else if (kind === 'life-policy') {
          const reward = current();
          if (!reward || !['active', 'achieved'].includes(reward.status)) throw Error(tr('请先创建或恢复当前心愿'));
          const [sourceKind, sourceId] = String(values.source || '').split('|');
          if (sourceKind !== 'routine' || !sourceId) throw Error(tr('请选择日常项目'));
          if (!life.routines.some(r => r.items.some(i => i.id === sourceId))) throw Error(tr('日常项目不存在，请重新选择'));
          const baseUnits = parseUnits(values.base, { allowZero: true, max: MAX_POINTS, label: tr('日常积分') });
          const mode = ['none', 'deadline', 'window'].includes(values.mode) ? values.mode : 'none';
          app.rewards.bind('routine', sourceId, baseUnits ? {
            baseUnits, mode, start: values.start || null, end: values.end || null,
            early: values.early || null, rewardId: reward.id
          } : null);
          ui.lifePanel = null;
          render();
          toast(tr('日常奖励已保存'));
        } else if (kind === 'life-routine') {
          const existing = life.routines.find(r => r.id === form.dataset.id);
          const items = [...form.querySelectorAll('[data-life-item]')].map(row => {
            const weekdays = row.querySelector('[name=weekdays]')?.value.trim();
            return {
              id: row.dataset.id || undefined,
              title: String(row.querySelector('[name=itemTitle]')?.value || '').trim(),
              note: String(row.querySelector('[name=itemNote]')?.value || ''),
              cadence: row.querySelector('[name=cadence]')?.value === 'weekdays' ? 'weekdays' : 'days',
              interval: Number(row.querySelector('[name=interval]')?.value || 1),
              weekdays: weekdays ? weekdays.split(',').map(v => /^\s*[0-6]\s*$/.test(v) ? Number(v) : NaN) : [],
              pointsUnits: parseUnits(row.querySelector('[name=pointsUnits]')?.value, { allowZero: true, max: MAX_POINTS, label: tr('日常积分') })
            };
          });
          const fields = {
            title: String(values.title ?? '').trim(), anchor: String(values.anchor ?? ''),
            start: values.start || null, end: values.end || null, strict: data.has('strict'),
            active: existing?.active ?? true, items
          };
          app.routines.save(fields, form.dataset.id || null);
          ui.lifeEditRoutine = null; ui.lifePanel = null;
          render();
          toast(tr('日常清单已保存'));
        } else if (kind === 'life-date') {
          const date = String(values.date || '');
          if (!validDate(date)) throw Error(tr('请选择有效日期'));
          ui.lifeDate = date; ui.lifePanel = null;
          paint();
        } else if (kind === 'life-steps') {
          const stepId = form.dataset.id || null;
          const pointsUnits = parseUnits(values.pointsUnits, { allowZero: true, max: MAX_POINTS, label: tr('小步积分') });
          const limitText = String(values.dailyLimit ?? '').trim();
          const dailyLimit = limitText === '' ? null : Number(limitText);
          if (dailyLimit != null && (!Number.isSafeInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 100000)) throw Error(tr('每日上限应为 1–100000 的整数，留空为不限'));
          const savedId = app.steps.save({ title: String(values.title ?? '').trim(), pointsUnits, dailyLimit, haptics: data.has('haptics') }, stepId);
          const tabId = savedId || stepId || getState().life.selectedStepId;
          ui.lifePanel = { ...(ui.lifePanel ?? {}), type: 'steps', tabId, newForm: false };
          render();
          toast(stepId ? tr('小步设置已保存') : tr('小步已创建'));
        } else if (kind === 'life-stats') {
          const rewardId = String(values.rewardId ?? ui.lifeStatsReward ?? 'current');
          if (!['current', 'all'].includes(rewardId) && !life.rewards.some(r => r.id === rewardId)) throw Error(tr('统计心愿无效'));
          const group = ['source', 'kind'].includes(values.group) ? values.group : 'source';
          const range = ['all', 'today', '7', '30'].includes(String(values.range)) ? String(values.range) : 'all';
          ui.lifeStatsReward = rewardId; ui.lifeStatsGroup = group; ui.lifeStatsRange = range;
          paint();
        } else {
          // 未知的 life-* 表单仍由 main 的旧路由兜底；这里返回 true 表示已接管表单提交。
          return true;
        }
      } catch (e) { toastError(e); }
      return true;
    }
  };
}
