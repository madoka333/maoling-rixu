import { language, tr } from '../i18n/index.js';
import { pageHead, panel, btn, esc } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { localDate } from '../core/date.js';
import { currentReward, rewardTotal } from '../domain/rewards.js';
import { buildOccurrence, routineToday, routineCompletionIssue } from '../domain/routines.js';
import { stepToday } from '../domain/small-steps.js';
import { rewardStats } from '../domain/reward-stats.js';

export const points = units => {
  const n = Number(units);
  if (!Number.isFinite(n)) return '0';
  return (n / 100).toLocaleString(language(), { maximumFractionDigits: 2 });
};
const pointInput = units => {
  const n = Number(units);
  return Number.isFinite(n) ? (n / 100).toFixed(2) : '0.00';
};
const signedPoints = units => (Number(units) > 0 ? '+' : '') + points(units);
const input = (name, value = '', type = 'text', extra = '') => '<input class="input" name="' + name + '" type="' + type + '" value="' + esc(value ?? '') + '" ' + extra + '>';
const label = (title, content, hint = '') => '<label class="field"><span class="field-label">' + title + (hint ? '<span class="hint">' + hint + '</span>' : '') + '</span>' + content + '</label>';
const select = (name, options, value, extra = '') => '<select class="input" name="' + esc(name) + '" ' + extra + '>' + options.map(([v, t]) => '<option value="' + esc(v) + '"' + (String(value) === String(v) ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>';
const hint = text => '<p class="form-hint">' + text + '</p>';
const statusText = { active: '进行中', paused: '已暂停', achieved: '已达成', claimed: '已实现', archived: '已归档' };
const kindText = { buy: '想买的东西', do: '想做的事情' };
const sourceKindText = { plan: '计划', routine: '日常', step: '小步', buy: '想买', do: '想做' };
const statusChip = status => '<span class="chip life-status ' + esc(status) + '">' + esc(tr(statusText[status]) ?? tr('未知状态')) + '</span>';
const quick = (action, title, sub, iconName, extra = '') =>
  '<button type="button" class="life-quick" data-action="' + esc(action) + '" ' + extra + '><span class="life-quick-icon">' + icon(iconName, 18) + '</span><span><b>' + esc(title) + '</b><small>' + esc(sub) + '</small></span><span class="life-quick-arrow">' + icon('right', 15) + '</span></button>';

function percentOf(life, reward) {
  const total = rewardTotal(life, reward.id);
  const raw = reward.targetUnits > 0 ? total / reward.targetUnits * 100 : 0;
  return { total, raw, ring: Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 0 };
}
function ring(report, label) {
  const shown = Number.isFinite(report.raw) ? report.raw.toFixed(1) : '0.0';
  const fill = Number.isFinite(report.ring) ? report.ring : 0;
  return '<div class="life-ring" role="img" aria-label="' + esc(label) + '"><svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">' +
    '<circle class="life-ring-track" cx="60" cy="60" r="53" pathLength="100"></circle>' +
    '<circle class="life-ring-fill" cx="60" cy="60" r="53" pathLength="100" stroke-dasharray="' + fill + ' 100"></circle></svg>' +
    '<div class="life-ring-center"><b>' + shown + '<span>%</span></b><small>' + tr('当前进度') + '</small></div></div>';
}

/* 兼容首页与旧调用：data-life-focus 让主代理在后台刷新后仍能把焦点带回去。 */
export function progress(life, r) {
  const report = percentOf(life, r);
  const progressValue = Math.max(0, Math.min(r.targetUnits, report.total));
  const tail = r.status === 'claimed' && report.total < r.targetUnits
    ? ' ' + tr('· 已实现，进度有调整')
    : report.total >= r.targetUnits && r.status !== 'claimed' ? ' ' + tr('· 已达成') : '';
  return '<div class="wish-progress" data-life-focus="' + esc(r.id) + '">' +
    '<div class="wish-progress-label"><b>' + esc(r.title) + '</b><span class="mono">' + report.raw.toFixed(1) + '%</span></div>' +
    '<progress max="' + r.targetUnits + '" value="' + progressValue + '" aria-label="' + esc(r.title + tr('进度')) + '"></progress>' +
    '<p class="form-hint">' + points(report.total) + ' / ' + points(r.targetUnits) + ' ' + tr('分') + tail + '</p></div>';
}

/* 首页入口：即使功能未开启，小步也始终可达。 */
export function lifeSummary(state, now = new Date()) {
  const life = state.life ?? {};
  const current = currentReward(life);
  const due = life.enabled ? routineToday(life, now) : [];
  const remaining = due.reduce((n, o) => n + o.items.filter(i => i.status === 'todo').length, 0);
  const stepEntry = '<a class="life-step-entry" href="#/steps"><span class="life-step-entry-icon">' + icon('spark', 19) + '</span><span><b>' + tr('小步') + '</b><small>' + tr('只做眼前这一小步') + '</small></span><span class="life-quick-arrow">' + icon('arrow', 16) + '</span></a>';
  if (!life.enabled) {
    return '<section class="life-summary life-summary-off"><div class="life-summary-copy"><span class="eyebrow">' + tr('LIFE / 小步') + '</span><b>' + tr('从一小步开始。') + '</b><p>' + tr('功能未开启也可以打开专注页；开启后才会记录奖励与日常。') + '</p></div>' +
      '<div class="life-summary-actions">' + stepEntry + btn(tr('开启心愿与日常'), { action: 'life-enable', variant: 'primary' }) + '</div></section>';
  }
  const wish = current
    ? '<a class="life-summary-link" href="#/rewards">' + progress(life, current) + '</a>'
    : '<a class="life-summary-link life-summary-empty" href="#/rewards"><span class="eyebrow">' + tr('WISH / 当前心愿') + '</span><b>' + tr('还没有当前心愿') + '</b><small>' + tr('先定一个，再把每天的一小步放进去 →') + '</small></a>';
  return '<section class="life-summary"><div class="life-summary-main">' + wish + '</div><div class="life-summary-actions">' + stepEntry +
    '<a class="btn life-selfcheck-link" href="#/routines">' + (remaining ? tr('日常 ·') + ' ' + remaining + ' ' + tr('项待做') : due.length ? tr('查看今日日常') : tr('设置日常')) + '</a></div></section>';
}

function wishForm(state, panel) {
  const life = state.life;
  const current = currentReward(life);
  const reward = panel.id ? life.rewards.find(r => r.id === panel.id && !r.mergedInto) : null;
  const fresh = !reward;
  const title = fresh ? (current?.status === 'claimed' ? tr('开启下个心愿') : tr('新建当前心愿')) : tr('编辑当前心愿');
  const amount = reward?.amount == null ? '' : pointInput(reward.amount);
  return '<form class="form-stack life-dialog-form" data-form="life-wish" data-id="' + esc(reward?.id ?? '') + '">' +
    label(tr('心愿名称'), input('title', reward?.title, 'text', 'required maxlength="80" placeholder="' + tr('例如：换一副降噪耳机') + '"')) +
    label(tr('类型'), select('kind', [['buy', tr('想买的东西')], ['do', tr('想做的事情')]], reward?.kind ?? 'buy')) +
    label(tr('目标积分'), input('target', reward ? pointInput(reward.targetUnits) : '100.00', 'number', 'min="0.01" max="10000000" step="0.01" required'), tr('积分')) +
    hint(tr('统一用积分记录：可填 0.01–10000000，最多两位小数。编辑当前心愿会继承已积累积分；已实现后再新建从 0 开始。')) +
    label(tr('说明（可不填）'), '<textarea class="input" name="note" maxlength="1000">' + esc(reward?.note ?? '') + '</textarea>') +
    '<details class="life-form-more"><summary>' + tr('参考金额与换算') + ' <span>' + tr('可不填') + '</span></summary><div class="life-form-more-body">' +
    '<div class="form-grid">' + label(tr('参考金额（元）'), input('amount', amount, 'number', 'min="0" max="10000000" step="0.01"')) +
    label(tr('每 1 元折算积分'), input('conversionRate', reward?.conversionRate ?? 1, 'number', 'min="1" max="100000" step="1"')) + '</div>' +
    '<div class="form-grid">' + label(tr('币种'), input('currency', reward?.currency ?? 'CNY', 'text', 'maxlength="3" pattern="[A-Z]{3}"')) +
    '<div class="life-inline-action">' + btn(tr('按参考金额填入目标'), { action: 'life-calculate' }) + '</div></div>' +
    hint(tr('参考金额只用于估算，不会变成真实支出，也不会自动扣款。')) + '</div></details>' +
    '<div class="life-dialog-actions">' + btn(fresh ? tr('创建心愿') : tr('保存心愿'), { type: 'submit', variant: 'primary' }) +
    btn(tr('取消'), { action: 'life-panel-close' }) + '</div></form>';
}

function sourceName(state, sourceId) {
  const item = state.life.routines.flatMap(r => r.items).find(i => i.id === sourceId);
  return item ? tr('日常 ·') + ' ' + item.title : tr('已删除的日常项目');
}

function routinePolicies(life) {
  return life.policies.filter(p => p.kind === 'routine');
}

function policyRows(state) {
  const life = state.life, policies = routinePolicies(life);
  if (!policies.length) return hint(tr('还没有日常奖励设置。设置后，完成对应日常项目才会给当前心愿加分。'));
  return '<ul class="life-binding-list">' + policies.map(p => {
    const mode = ({ none: tr('基础分'), deadline: tr('截止规则'), window: tr('窗口加成') })[p.rule.mode] ?? tr('基础分');
    return '<li><div class="life-binding-copy"><b>' + esc(sourceName(state, p.sourceId)) + '</b><small>' + esc(currentReward(life)?.title ?? tr('等待设置当前心愿')) + ' · ' + points(p.rule.baseUnits) + ' ' + tr('分 ·') + ' ' + esc(mode) + '</small></div>' +
      btn(tr('解除'), { action: 'life-unbind', size: 'sm', extra: 'data-kind="routine" data-source="' + esc(p.sourceId) + '"' }) + '</li>';
  }).join('') + '</ul>';
}

function bindPanel(state, panel = {}) {
  const life = state.life, current = currentReward(life), policies = routinePolicies(life);
  if (!current || current.status !== 'active') {
    return '<div class="life-dialog-empty"><p>' + tr('日常奖励设置只用于进行中的当前心愿。') + '</p>' +
      '<a class="btn btn-primary" href="#/rewards" data-action="life-panel-close">' + tr('先查看当前心愿') + '</a></div>' + policyRows(state);
  }
  const items = life.routines.flatMap(r => r.items.map(i => ['routine|' + i.id, tr('日常 ·') + ' ' + r.title + ' / ' + i.title]));
  if (!items.length) {
    return '<div class="life-dialog-empty"><p>' + tr('先新建日常清单和项目，再设置日常奖励。') + '</p><a class="btn" href="#/routines">' + tr('去日常') + '</a></div>' + policyRows(state);
  }
  return '<div class="life-current-banner"><span class="eyebrow">CURRENT WISH</span><b>' + esc(current.title) + '</b><small>' + tr('计划不需要绑定，在完成时填写本次心愿积分；这里设置日常项目的奖励。') + '</small></div>' +
    '<form class="form-stack" data-form="life-policy">' +
    label(tr('选择日常项目'), select('source', items, panel.source ?? '')) +
    label(tr('每次完成积分'), input('base', panel.base ?? '10.00', 'number', 'min="0" max="100000" step="0.01" required'), tr('积分')) +
    '<div class="life-point-shortcuts" aria-label="' + tr('积分快捷值') + '">' + [[10, tr('10 分')], [20, tr('20 分')], [40, tr('40 分')]].map(([v, t]) => btn(t, { action: 'life-points', size: 'sm', extra: 'data-value="' + v + '"' })).join('') + '</div>' +
    label(tr('时间规则'), select('mode', [['none', tr('无期限 · 基础分')], ['deadline', tr('截止前正常，超时半分')], ['window', tr('窗口内 1.5 倍，超时半分')]], panel.mode ?? 'none')) +
    '<div class="form-grid">' + label(tr('窗口开始'), input('start', panel.start ?? '', 'time')) + label(tr('截止钟点'), input('end', panel.end ?? '', 'time')) + '</div>' +
    label(tr('提前奖励截止（仅截止模式，可不填）'), input('early', panel.early ?? '', 'time')) +
    hint(tr('计划完成时手动填写本次积分，不在这里绑定。钟点相对发生日，窗口可跨午夜；完不成日常不会自动扣分，撤销会按原规则精确扣回。')) +
    '<div class="life-dialog-actions">' + btn(tr('保存日常奖励'), { type: 'submit', variant: 'primary' }) + btn(tr('取消'), { action: 'life-panel-close' }) + '</div></form>' +
    '<div class="life-panel-subhead"><h3>' + tr('已设置') + '</h3><small>' + policies.length + ' ' + tr('条') + '</small></div>' + policyRows(state);
}

function historyPanel(state) {
  const life = state.life;
  const rows = life.rewards.filter(r => !r.mergedInto && (r.status === 'claimed' || r.status === 'archived'))
    .slice().sort((a, b) => (b.claimedAt ?? b.createdAt ?? 0) - (a.claimedAt ?? a.createdAt ?? 0));
  const body = rows.length
    ? '<ul class="life-history-list">' + rows.map(r => {
      const total = rewardTotal(life, r.id);
      const when = r.claimedAt ?? r.createdAt;
      return '<li><button type="button" class="life-history-row" data-action="life-history-stats" data-id="' + esc(r.id) + '">' +
        '<span class="life-history-main"><b>' + esc(r.title) + '</b><small>' + points(total) + ' / ' + points(r.targetUnits) + ' ' + tr('分') + (when ? ' · ' + esc(new Date(when).toLocaleDateString(language())) : '') + '</small></span>' +
        statusChip(r.status) + '<span class="life-history-arrow">' + icon('right', 16) + '</span></button></li>';
    }).join('') + '</ul>'
    : '<div class="life-dialog-empty"><p>' + tr('还没有已实现的心愿。达成并记录后，会在这里留下历史。') + '</p></div>';
  return '<div class="life-dialog-note">' + tr('实现过的心愿都在这里，点击查看它的积分来源。') + '</div>' + body;
}

function reminderPanel() {
  return '<div class="life-dialog-copy"><p>' + tr('到点时优先在应用内提醒；Android 允许系统通知后才能后台提醒。权限、省电策略和强停都可能让提醒延迟。') + '</p>' +
    '<p class="life-dialog-caution">' + tr('日常是手动记录，不包含实时睡眠或健康检测，也不会因为你睡觉自动完成。') + '</p></div>' +
    '<div class="life-panel-subhead"><h3>' + tr('提醒与悬浮') + '</h3></div>' +
    '<div class="life-reminder-actions">' +
    btn(tr('开启 / 关闭日常提醒'), { action: 'life-notifications', iconName: 'clock', block: true }) +
    btn(tr('实验性悬浮提示 · 开关'), { action: 'life-overlay', iconName: 'alert', block: true }) +
    btn(tr('测试悬浮提示'), { action: 'life-overlay-test', iconName: 'spark', block: true }) +
    '</div>' + hint(tr('悬浮提示默认关闭，需要额外系统授权，会显示在其他应用之上，30 秒后自动关闭。')) +
    '<div class="life-dialog-actions">' + btn(tr('完成'), { action: 'life-panel-close', variant: 'primary' }) + '</div>';
}

function managePanel(state) {
  const life = state.life, current = currentReward(life);
  const rows = life.rewards.filter(r => !r.mergedInto);
  const merged = life.rewards.filter(r => r.mergedInto).length;
  const canCreate = !current || current.status === 'claimed' || current.status === 'archived';
  const list = rows.length ? '<ul class="life-manage-list">' + rows.map(r => {
    const isCurrent = current?.id === r.id;
    const total = rewardTotal(life, r.id);
    const actions = [];
    if (r.status === 'active' || r.status === 'paused') {
      actions.push(btn(tr('编辑'), { action: 'life-wish-edit', id: r.id, size: 'sm' }));
      actions.push(btn(r.status === 'active' ? tr('暂停') : tr('继续'), { action: 'life-wish-status', id: r.id, size: 'sm', extra: 'data-value="' + (r.status === 'active' ? 'paused' : 'active') + '"' }));
    } else if (r.status === 'achieved') {
      actions.push(btn(tr('记录心愿实现'), { action: 'life-achievement', id: r.id, size: 'sm' }));
      actions.push(btn(tr('编辑'), { action: 'life-wish-edit', id: r.id, size: 'sm' }));
    } else if (isCurrent && r.status === 'claimed') {
      actions.push(btn(tr('开启下个心愿'), { action: 'life-wish-new', size: 'sm', variant: 'primary' }));
      actions.push(btn(tr('归档'), { action: 'life-wish-status', id: r.id, size: 'sm', extra: 'data-value="archived"' }));
    }
    if (r.status === 'claimed' || r.status === 'archived') actions.push(btn(tr('统计'), { action: 'life-history-stats', id: r.id, size: 'sm' }));
    return '<li class="' + (isCurrent ? 'is-current' : '') + '"><div class="life-manage-main"><div class="life-manage-title"><b>' + esc(r.title) + '</b>' + statusChip(r.status) + (isCurrent ? '<span class="chip accent">' + tr('当前') + '</span>' : '') + '</div>' +
      '<small>' + esc(tr(kindText[r.kind]) ?? tr('心愿')) + ' · ' + points(total) + ' / ' + points(r.targetUnits) + ' ' + tr('分') + '</small></div><div class="life-manage-actions">' + actions.join('') + '</div></li>';
  }).join('') + '</ul>' : '<div class="life-dialog-empty"><p>' + tr('还没有心愿。') + '</p></div>';
  return '<div class="life-dialog-note">' + tr('同一时间只保留一个当前心愿。旧版未实现心愿的合并由本机数据迁移完成，旧的奖励流水会保留。') + '</div>' + list +
    (merged ? '<p class="form-hint">' + tr('另有') + ' ' + merged + ' ' + tr('个旧版心愿已合并到当前心愿。') + '</p>' : '') +
    '<div class="life-dialog-actions">' + (canCreate ? btn(current ? tr('开启下个心愿') : tr('新建心愿'), { action: 'life-wish-new', variant: 'primary' }) : '') + btn(tr('关闭'), { action: 'life-panel-close' }) + '</div>';
}

function stepPanel(state, panel) {
  const life = state.life;
  const steps = life.steps ?? [];
  const tabId = panel.newForm ? null : (panel.tabId ?? life.selectedStepId ?? steps[0]?.id ?? null);
  const editing = tabId ? steps.find(s => s.id === tabId) : null;
  const tabs = steps.map(s => '<button type="button" class="life-step-tab' + (s.id === tabId ? ' active' : '') + (s.id === life.selectedStepId ? ' current' : '') +
    '" role="tab" aria-selected="' + (s.id === tabId) + '" data-action="life-step-tab" data-id="' + esc(s.id) + '"><span>' + esc(s.title) + '</span>' +
    (s.id === life.selectedStepId ? '<small>' + tr('当前') + '</small>' : '') + '</button>').join('');
  const form = '<form class="form-stack" data-form="life-steps" data-id="' + esc(editing?.id ?? '') + '">' +
    label(tr('小步名称'), input('title', editing?.title, 'text', 'required maxlength="80" placeholder="' + tr('例如：读一页书') + '"')) +
    label(tr('每次积分'), input('pointsUnits', pointInput(editing?.pointsUnits ?? 100), 'number', 'min="0" max="100000" step="0.01" required'), tr('积分')) +
    label(tr('每日上限（可不填）'), input('dailyLimit', editing?.dailyLimit ?? '', 'number', 'min="1" max="100000" step="1" placeholder="' + tr('不限制') + '"'), tr('次')) +
    '<label class="toggle-row"><input name="haptics" type="checkbox"' + (life.haptics ? ' checked' : '') + '><span>' + tr('轻震动反馈') + ' <small>' + tr('只在本机触发，关闭不影响积分') + '</small></span></label>' +
    hint(tr('每次点按最多记录一次，今日所得按实际积分累计。到上限后按钮会禁用，不会自动转成分数或其他奖励。')) +
    '<div class="life-dialog-actions">' + btn(editing ? tr('保存小步设置') : tr('创建小步'), { type: 'submit', variant: 'primary' }) +
    (editing ? btn(tr('取消编辑'), { action: 'life-step-new' }) : '') + '</div></form>';
  const list = steps.length ? '<ul class="life-step-manage-list">' + steps.map(s =>
    '<li><div class="life-step-manage-main"><b>' + esc(s.title) + '</b><small>' + tr('每次 +') + points(s.pointsUnits) + ' ' + tr('分 ·') + ' ' + (s.dailyLimit == null ? tr('不限次数') : tr('每日最多') + ' ' + s.dailyLimit + ' ' + tr('次')) + (s.active ? '' : ' ' + tr('· 已暂停')) + '</small></div>' +
    '<div class="life-step-manage-actions">' + btn(s.id === life.selectedStepId ? tr('当前目标') : tr('设为当前'), { action: 'life-step-select', id: s.id, size: 'sm', disabled: s.id === life.selectedStepId || !s.active }) +
    btn(s.active ? tr('暂停') : tr('启用'), { action: 'life-step-active', id: s.id, size: 'sm' }) + btn(tr('删除'), { action: 'life-step-remove', id: s.id, size: 'sm', variant: 'danger' }) + '</div></li>').join('') + '</ul>'
    : hint(tr('还没有小步模板。创建后，专注页只显示当前这一个极小目标。'));
  return '<div class="life-step-panel-head"><div><span class="eyebrow">STEP TEMPLATES</span><h3>' + tr('小步模板') + '</h3></div>' +
    '<button type="button" class="life-haptic-toggle" data-action="life-step-haptics" aria-pressed="' + Boolean(life.haptics) + '">' + tr('轻震动 ·') + ' ' + (life.haptics ? tr('开') : tr('关')) + '</button></div>' +
    (steps.length ? '<div class="life-step-tabs" role="tablist" aria-label="' + tr('切换小步模板') + '">' + tabs + '</div>' : '') +
    '<div class="life-step-panel-body"><div class="life-panel-subhead"><h3>' + (editing ? tr('编辑模板') : tr('新建模板')) + '</h3><small>' + tr('多个模板之间可随时切换') + '</small></div>' + form + '</div>' +
    '<div class="life-panel-subhead"><h3>' + tr('全部模板') + '</h3><small>' + steps.length + ' ' + tr('个') + '</small></div>' + list +
    '<div class="life-dialog-actions">' + btn(tr('新建模板'), { action: 'life-step-new' }) + btn(tr('完成'), { action: 'life-panel-close', variant: 'primary' }) + '</div>';
}

function statFilterValue(ui) {
  return {
    rewardId: ui.lifeStatsReward ?? 'current',
    group: ['source', 'kind'].includes(ui.lifeStatsGroup) ? ui.lifeStatsGroup : 'source',
    range: ['all', 'today', '7', '30'].includes(String(ui.lifeStatsRange)) ? String(ui.lifeStatsRange) : 'all'
  };
}
function historyRewards(life) {
  return life.rewards.filter(r => !r.mergedInto && (r.status === 'claimed' || r.status === 'archived'));
}
function statSelect(name, dataName, options, active) {
  return '<select class="input life-stat-select" name="' + esc(name) + '" data-life-stat-' + dataName + '="true" aria-label="' + esc(name) + '">' +
    options.map(([value, title]) => '<option value="' + esc(value) + '"' + (String(active) === String(value) ? ' selected' : '') + '>' + esc(title) + '</option>').join('') + '</select>';
}
function statOptionsUI(state, ui) {
  const history = historyRewards(state.life);
  return {
    reward: [['current', tr('当前心愿')], ...history.map(r => [r.id, r.title + ' ' + tr('· 已实现')]), ['all', tr('全部心愿 / 来源')]],
    group: [['source', tr('按来源')], ['kind', tr('按类型')]],
    range: [['all', tr('全部时间')], ['today', tr('今天')], ['7', tr('近 7 天')], ['30', tr('近 30 天')]]
  };
}
function statFilters(state, ui) {
  const chosen = statFilterValue(ui), options = statOptionsUI(state, ui);
  return '<form class="life-stats-filters" data-form="life-stats">' +
    '<label class="field"><span class="field-label">' + tr('心愿') + '</span>' + statSelect('rewardId', 'reward', options.reward, chosen.rewardId) + '</label>' +
    '<label class="field"><span class="field-label">' + tr('分组') + '</span>' + statSelect('group', 'group', options.group, chosen.group) + '</label>' +
    '<label class="field"><span class="field-label">' + tr('范围') + '</span>' + statSelect('range', 'range', options.range, chosen.range) + '</label>' +
    '<button type="submit" class="btn life-stat-apply">' + tr('查看') + '</button></form>';
}
function statReport(life, ui, now) {
  return rewardStats(life, { ...statFilterValue(ui), now });
}
function statRowSorted(rows) {
  return (rows ?? []).slice().sort((a, b) => {
    const an = Number(a.units) < 0, bn = Number(b.units) < 0;
    if (an !== bn) return an ? 1 : -1;
    return Number(b.units) - Number(a.units);
  });
}
function statEntryTime(at) {
  const date = new Date(at);
  return Number.isNaN(+date) ? tr('时间未知') : date.toLocaleString(language(), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}
function statDetailPanel(state, ui, now) {
  const report = statReport(state.life, ui, now);
  const row = (report.rows ?? []).find(r => String(r.key) === String(ui.lifePanel?.key));
  if (!row) return '<div class="life-dialog-empty"><p>' + tr('这条来源已经不在当前筛选范围内。') + '</p><div class="life-dialog-actions">' + btn(tr('关闭'), { action: 'life-panel-close' }) + '</div></div>';
  const entries = (row.entries ?? []).slice().sort((a, b) => Number(b.at) - Number(a.at));
  return '<div class="life-source-hero"><span class="eyebrow">' + tr('NET / 净额') + '</span>' +
    '<p><b>' + signedPoints(row.units) + ' ' + tr('分') + '</b><span>' + (row.count ?? entries.length) + ' ' + tr('次 · 含撤销') + '</span></p></div>' +
    (entries.length ? '<ul class="life-entry-list">' + entries.map(e => '<li><div><b>' + esc(e.title ?? row.title ?? tr('记录')) + '</b><small>' + esc(statEntryTime(e.at)) + '</small></div>' +
      '<span class="life-entry-units' + (Number(e.units) < 0 ? ' negative' : '') + '">' + signedPoints(e.units) + ' ' + tr('分') + '</span></li>').join('') + '</ul>' : hint(tr('没有符合范围的流水。'))) +
    '<div class="life-dialog-actions">' + btn(tr('关闭'), { action: 'life-panel-close', variant: 'primary' }) + '</div>';
}

function lifeDialog(type, title, sub, body, footer = '') {
  return '<dialog role="dialog" aria-modal="true" class="life-dialog" id="life-panel" data-life-panel="' + esc(type) + '" aria-labelledby="life-panel-title">' +
    '<div class="life-dialog-shell"><header class="life-dialog-head"><div class="life-dialog-heading"><span class="eyebrow">' + esc(sub) + '</span><h2 id="life-panel-title">' + esc(title) + '</h2></div>' +
    '<button type="button" class="icon-btn life-dialog-close" data-action="life-panel-close" aria-label="' + tr('关闭二级面板') + '">' + icon('x', 19) + '</button></header>' +
    '<div class="life-dialog-body">' + body + '</div>' + (footer ? '<footer class="life-dialog-foot">' + footer + '</footer>' : '') + '</div></dialog>';
}
function renderLifePanel(state, ui, now = new Date()) {
  const panelState = ui.lifePanel;
  if (!panelState?.type) return '';
  const type = panelState.type;
  if (type === 'wish-form') {
    const current = currentReward(state.life);
    const reward = panelState.id ? state.life.rewards.find(r => r.id === panelState.id && !r.mergedInto) : null;
    return lifeDialog(type, reward ? tr('编辑当前心愿') : current?.status === 'claimed' ? tr('开启下个心愿') : tr('新建当前心愿'), tr('WISH / 名称与目标'), wishForm(state, panelState));
  }
  if (type === 'routine-form') return lifeDialog(type, panelState.id ? tr('编辑日常清单') : tr('新建日常清单'), tr('ROUTINE / 每项积分'), routineEditorPanel(state, ui, now));
  if (type === 'routines') return lifeDialog(type, tr('日常清单管理'), tr('ROUTINE / 周期与顺序'), routineManagePanel(state));
  if (type === 'routine-date') return lifeDialog(type, tr('回看已记录日期'), tr('ROUTINE / 历史'), '<form class="form-stack" data-form="life-date">' + label(tr('日期'), input('date', ui.lifeDate || localDate(now), 'date', 'max="' + localDate(now) + '" required')) + btn(tr('查看'), { type: 'submit', variant: 'primary' }) + '</form>');
  if (type === 'bind') return lifeDialog(type, tr('日常奖励设置'), tr('ROUTINE / 日常奖励'), bindPanel(state, panelState));
  if (type === 'history') return lifeDialog(type, tr('已实现的历史'), tr('ARCHIVE / 已实现心愿'), historyPanel(state));
  if (type === 'remind') return lifeDialog(type, tr('提醒设置'), tr('REMINDER / 本机提示'), reminderPanel());
  if (type === 'manage') return lifeDialog(type, tr('心愿列表管理'), tr('MANAGE / 唯一当前心愿'), managePanel(state));
  if (type === 'steps') return lifeDialog(type, tr('小步设置'), tr('STEPS / 模板与积分'), stepPanel(state, panelState));
  if (type === 'stat-source') {
    const report = statReport(state.life, ui, now);
    const row = (report.rows ?? []).find(r => String(r.key) === String(panelState.key));
    return lifeDialog(type, row?.title ?? tr('来源流水'), tr('DETAIL / 来源明细'), statDetailPanel(state, ui, now));
  }
  return lifeDialog(type, tr('选项不可用'), tr('LIFE / 菜单'), '<div class="life-dialog-empty"><p>' + tr('这个面板已经失效，请返回重试。') + '</p><div class="life-dialog-actions">' + btn(tr('关闭'), { action: 'life-panel-close', variant: 'primary' }) + '</div></div>');
}

export function renderRewards({ state, ui }) {
  const life = state.life, current = currentReward(life);
  const history = historyRewards(life);
  const historyButton = '<button type="button" class="life-history-corner" data-action="life-history"><span>' + icon('clock', 15) + ' ' + tr('已实现历史') + '</span><b>' + history.length + '</b></button>';
  const offNotice = !life.enabled ? '<div class="life-feature-off"><span class="life-feature-off-icon">' + icon('alert', 18) + '</span><span><b>' + tr('心愿与日常未开启') + '</b><small>' + tr('可以先建心愿；开启后才会记录奖励积分和小步完成。') + '</small></span>' + btn(tr('开启'), { action: 'life-enable', variant: 'primary', size: 'sm' }) + '</div>' : '';
  if (!current) {
    return '<div class="page-enter life-wish-page"><header class="life-wish-head"><div><span class="eyebrow">' + tr('WISH / 当前心愿') + '</span><h1>' + tr('只放一个正在靠近的心愿。') + '</h1><p>' + tr('每一点积累，都有一个去处。普通修改心愿会保留进度。') + '</p></div>' + historyButton + '</header>' + offNotice +
      '<section class="life-hero life-hero-empty"><span class="life-hero-orbit">' + icon('spark', 30) + '</span><h2>' + tr('还没有当前心愿') + '</h2><p>' + tr('先写下一个想买或想做的事，目标用积分表示。之后每一小步都会有归处。') + '</p>' +
        btn(tr('新建当前心愿'), { action: 'life-wish-new', variant: 'primary' }) + '</section>' +
      quickGrid(state, false) + renderLifePanel(state, ui) + '</div>';
  }
  const report = percentOf(life, current);
  const isActive = current.status === 'active';
  let actions = '';
  if (isActive || current.status === 'paused') {
    actions = btn(tr('编辑心愿'), { action: 'life-wish-edit', id: current.id }) +
      (current.status === 'active' ? btn(tr('暂停'), { action: 'life-wish-status', id: current.id, extra: 'data-value="paused"' }) : btn(tr('继续'), { action: 'life-wish-status', id: current.id, variant: 'primary', extra: 'data-value="active"' }));
  } else if (current.status === 'achieved') {
    actions = btn(tr('记录心愿实现'), { action: 'life-achievement', id: current.id, variant: 'primary', size: 'lg' }) +
      btn(tr('编辑心愿'), { action: 'life-wish-edit', id: current.id }) + btn(tr('查看列表'), { action: 'life-wish-manage' });
  } else if (current.status === 'claimed') {
    actions = btn(tr('开启下个心愿'), { action: 'life-wish-new', variant: 'primary', size: 'lg' }) + btn(tr('查看历史'), { action: 'life-history' });
  } else actions = btn(tr('列表管理'), { action: 'life-wish-manage' });
  return '<div class="page-enter life-wish-page"><header class="life-wish-head"><div><span class="eyebrow">' + tr('WISH / 当前心愿') + '</span><h1>' + tr('把今天，靠近一点。') + '</h1><p>' + tr('唯一当前心愿 · 统一积分 · 每一小步都算数。') + '</p></div>' + historyButton + '</header>' + offNotice +
    '<section class="life-hero" data-life-focus="' + esc(current.id) + '"><div class="life-hero-ring">' + ring(report, current.title + tr('，当前进度') + ' ' + report.raw.toFixed(1) + '%') + '</div>' +
      '<div class="life-hero-copy"><div class="life-hero-meta">' + statusChip(current.status) + '<span class="chip life-kind">' + esc(tr(kindText[current.kind]) ?? tr('心愿')) + '</span></div>' +
      '<h2>' + esc(current.title) + '</h2>' +
      '<p class="life-hero-amount"><b>' + points(report.total) + '</b><span>/ ' + points(current.targetUnits) + ' ' + tr('分') + '</span></p>' +
      (current.note ? '<p class="life-hero-note">' + esc(current.note) + '</p>' : '') +
      (current.status === 'achieved' ? '<p class="life-hero-state">' + tr('已经达成，记录实现事实后就可以开启下一个心愿。') + '</p>' : current.status === 'claimed' ? '<p class="life-hero-state">' + tr('这个心愿已经实现。下一个心愿会从 0 开始。') + '</p>' : current.status === 'paused' ? '<p class="life-hero-state">' + tr('心愿已暂停。恢复后才能继续获得奖励积分。') + '</p>' : '<p class="life-hero-state">' + tr('不追求一次做完，只记录今天真实完成的那一步。') + '</p>') +
      '<div class="life-hero-actions">' + actions + '</div></div>' +
      '<button type="button" class="life-stat-entry" data-action="life-wish-stats"><span class="life-stat-entry-icon">' + icon('today', 19) + '</span><span><b>' + tr('查看统计') + '</b><small>' + tr('来源、类型与总进度') + '</small></span><span class="life-quick-arrow">' + icon('arrow', 16) + '</span></button>' +
    '</section>' + quickGrid(state, true) + renderLifePanel(state, ui) + '</div>';
}

function quickGrid(state, hasCurrent) {
  return '<section class="life-quick-grid" aria-label="' + tr('心愿快捷入口') + '">' +
    quick('life-wish-bind', tr('日常奖励设置'), hasCurrent ? tr('计划完成时再填积分') : tr('先建一个当前心愿'), 'check') +
    quick('life-wish-reminders', tr('提醒设置'), tr('应用内与系统提醒'), 'clock') +
    quick('life-wish-manage', tr('列表管理'), tr('状态、归档与旧版合并'), 'settings') +
    '<a class="life-quick life-quick-link" href="#/steps"><span class="life-quick-icon">' + icon('spark', 18) + '</span><span><b>' + tr('小步专注') + '</b><small>' + tr('只做眼前这一小步') + '</small></span><span class="life-quick-arrow">' + icon('right', 15) + '</span></a>' +
    '<a class="life-quick life-quick-link" href="#/routines"><span class="life-quick-icon">' + icon('plans', 18) + '</span><span><b>' + tr('日常') + '</b><small>' + tr('周期、顺序与每项积分') + '</small></span><span class="life-quick-arrow">' + icon('right', 15) + '</span></a>' +
    '</section>';
}

function stepDisabledReason(state, current, step, today) {
  if (!state.life.enabled) return { text: tr('心愿与小步功能未开启。开启后才能记录。'), action: 'life-enable', label: tr('开启功能') };
  if (!current) return { text: tr('还没有当前心愿。先定一个想靠近的目标。'), href: '#/rewards', label: tr('创建当前心愿') };
  if (current.status === 'achieved') return { text: tr('当前心愿已达成，先记录实现或开启下个心愿。'), href: '#/rewards', label: tr('查看当前心愿') };
  if (current.status !== 'active') return { text: tr('当前心愿不在进行中。恢复或修改后才能给小步加分。'), href: '#/rewards', label: tr('修改当前心愿') };
  if (!step) return { text: tr('还没有小步模板。先选一个极小目标。'), action: 'life-steps-manage', label: tr('设置小步') };
  if (step.active === false) return { text: tr('这个小步已暂停，启用后才能继续。'), action: 'life-steps-manage', label: tr('管理小步') };
  if (today.limitReached) return { text: tr('今天的次数已经到上限。休息一下，明天再来。'), action: 'life-steps-manage', label: tr('调整设置') };
  return null;
}

export function renderSteps({ state, ui, now = new Date() }) {
  const life = state.life, current = currentReward(life);
  const steps = life.steps ?? [];
  const step = steps.find(s => s.id === life.selectedStepId) ?? (steps.length === 1 ? steps[0] : null);
  let today = { count: 0, units: 0, lastId: null, limitReached: false };
  if (step && life.enabled) {
    try { today = stepToday(life, step.id, now); } catch (e) { today = { ...today, error: e.message }; }
  }
  const count = Number(today.count) || 0, units = Number(today.units) || 0;
  const reached = Boolean(today.limitReached || (step?.dailyLimit != null && count >= step.dailyLimit));
  const todayStats = { ...today, count, units, limitReached: reached };
  const disabled = stepDisabledReason(state, current, step, todayStats);
  const activeReason = disabled ? disabled : { text: tr('点一下，只记录这一次。'), action: '', label: '' };
  const action = disabled?.action ? btn(disabled.label, { action: disabled.action, variant: 'primary' }) : disabled?.href ? '<a class="btn btn-primary" href="' + esc(disabled.href) + '">' + esc(disabled.label) + '</a>' : '';
  const stepHint = step ? tr('每次 +') + points(step.pointsUnits) + ' ' + tr('分') + (step.dailyLimit == null ? ' ' + tr('· 今日不限次') : ' ' + tr('· 今日上限') + ' ' + step.dailyLimit + ' ' + tr('次')) : tr('在管理里选择或创建一个极小目标');
  return '<div class="page-enter life-steps-page">' +
    '<header class="life-steps-head"><a class="life-steps-back" href="#/rewards" data-nav="rewards"><span>' + icon('right', 18) + '</span>' + tr('心愿') + '</a>' +
    '<div class="life-steps-head-title"><span class="eyebrow">ONE SMALL STEP</span><b>' + tr('小步') + '</b></div>' +
    '<button type="button" class="life-steps-manage" data-action="life-steps-manage"><span>' + icon('settings', 18) + '</span>' + tr('管理') + '</button></header>' +
    '<section class="life-step-focus"><div class="life-step-kicker">' + esc(step ? tr('当前极小目标') : tr('等待一个小目标')) + '</div><h1>' + esc(step?.title ?? tr('只做眼前这一小步。')) + '</h1><p>' + esc(stepHint) + '</p>' +
      '<button type="button" class="life-step-big' + (disabled ? ' is-disabled' : '') + '" data-action="life-step-tap"' + (disabled ? ' disabled' : '') + ' aria-describedby="life-step-reason"><span class="life-step-big-inner">' + icon('check', 38) + '<b>' + tr('完成一小步') + '</b><small>' + (step ? '+' + points(step.pointsUnits) + ' ' + tr('分') : tr('选择目标')) + '</small></span></button>' +
      '<p class="life-step-reason' + (disabled ? ' is-blocked' : '') + '" id="life-step-reason">' + esc(activeReason.text) + '</p>' + action + '</section>' +
    '<section class="life-step-today"><div class="life-step-metric"><span>' + tr('今日次数') + '</span><b>' + count + '</b><small>' + tr('次') + '</small></div><div class="life-step-metric"><span>' + tr('今日所得') + '</span><b>' + points(units) + '</b><small>' + tr('分') + '</small></div></section>' +
    btn(tr('撤销上次'), { action: 'life-step-reverse', id: step?.id ?? '', block: true, disabled: !life.enabled || !step || !todayStats.lastId, iconName: 'undo' }) +
    '<p class="life-step-footnote">' + tr('做完再点。每一个很小的完成，都值得留下一点进度。') + '</p>' +
    renderLifePanel(state, ui, now) + '</div>';
}

export function renderStats({ state, ui, now = new Date() }) {
  const life = state.life;
  const report = rewardStats(life, { ...statFilterValue(ui), now });
  const rows = statRowSorted(report.rows);
  const maxAbs = rows.reduce((n, r) => Math.max(n, Math.abs(Number(r.units) || 0)), 0);
  const percent = Number(report.percent);
  const ringReport = { raw: Number.isFinite(percent) ? percent : 0, ring: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0 };
  const rowHtml = rows.length ? rows.map(row => {
    const units = Number(row.units) || 0, width = maxAbs > 0 ? Math.min(100, Math.abs(units) / maxAbs * 100) : 0;
    return '<li><button type="button" class="life-stat-row' + (units < 0 ? ' negative' : '') + '" data-action="life-stat-source" data-key="' + esc(row.key) + '">' +
      '<span class="life-stat-row-head"><span class="life-stat-row-title">' + esc(row.title ?? tr('未知来源')) + '</span><span class="life-stat-row-units">' + signedPoints(units) + ' ' + tr('分') + '</span></span>' +
      '<span class="life-stat-bar" aria-hidden="true"><span class="life-stat-bar-fill" style="--life-bar:' + width + '%"></span></span>' +
      '<span class="life-stat-row-meta"><span>' + esc(tr(sourceKindText[row.kind]) ?? '') + ' · ' + (row.count ?? 0) + ' ' + tr('次') + '</span><span>' + tr('查看流水') + ' ' + icon('right', 13) + '</span></span></button></li>';
  }).join('') : '';
  return '<div class="page-enter life-stats-page"><header class="life-wish-head life-stats-head"><div><a class="life-back-link" href="#/rewards" data-nav="rewards">' + icon('right', 15) + ' ' + tr('当前心愿') + '</a><span class="eyebrow">' + tr('STATS / 来源与进度') + '</span><h1>' + tr('每一点，都有来路。') + '</h1><p>' + tr('按来源或类型看积分从哪里来，再把一整条流水摊开。') + '</p></div></header>' +
    statFilters(state, ui) +
    '<section class="life-stats-hero"><div class="life-hero-ring">' + ring(ringReport, (report.title || tr('全部心愿')) + tr('，进度') + ' ' + (Number.isFinite(percent) ? percent.toFixed(1) : '0.0') + '%') + '</div>' +
      '<div class="life-stats-hero-copy"><span class="eyebrow">' + tr('TOTAL / 已积累') + '</span><h2>' + esc(report.title ?? tr('全部心愿')) + '</h2><p class="life-hero-amount"><b>' + points(report.earned) + '</b><span>/ ' + points(report.targetUnits) + ' ' + tr('分') + '</span></p>' +
      '<p class="life-stats-percent">' + (Number.isFinite(percent) ? percent.toFixed(1) : '0.0') + '% <small>' + tr('总进度') + '</small></p></div></section>' +
    '<section class="life-stat-source-section"><div class="life-panel-subhead"><h3>' + (statFilterValue(ui).group === 'kind' ? tr('按类型') : tr('来源横柱')) + '</h3><small>' + tr('从高到低 · 负分置末') + '</small></div>' +
      (rows.length ? '<ol class="life-stat-rows">' + rowHtml + '</ol>' : '<div class="life-dialog-empty"><p>' + tr('这个范围里还没有积分流水。') + '</p><a class="btn" href="#/steps">' + tr('去完成一小步') + '</a></div>') +
      '<p class="form-hint">' + tr('圆环显示所选心愿的累计总进度；时间范围只筛选下方来源。柱长按最大绝对值等比显示，撤销按净值计算。') + '</p></section>' +
    renderLifePanel(state, ui, now) + '</div>';
}

/* 日常编辑器只在保存时把“积分”转成后端 cent units；显示始终是积分。 */
export function itemEditor(item = {}, index = 0) {
  return '<fieldset class="life-item-editor" data-life-item data-id="' + esc(item.id ?? '') + '"><legend>' + tr('日常项目') + ' ' + (index + 1) + '</legend>' +
    label(tr('项目名称'), input('itemTitle', item.title, 'text', 'required maxlength="80"')) +
    label(tr('说明（可不填）'), input('itemNote', item.note, 'text', 'maxlength="500"')) +
    label(tr('完成一次积分'), input('pointsUnits', pointInput(item.pointsUnits ?? 0), 'number', 'min="0" max="100000" step="0.01" required'), tr('积分')) +
    '<div class="form-grid">' + label(tr('周期'), select('cadence', [['days', tr('每 N 天一次（1 为每天）')], ['weekdays', tr('每周指定日')]], item.cadence ?? 'days')) +
    label(tr('N 天'), input('interval', item.interval ?? 1, 'number', 'min="1" max="365" step="1"')) + '</div>' +
    label(tr('指定星期（0 周日，1–6 周一至周六，逗号分隔）'), input('weekdays', (item.weekdays ?? []).join(','), 'text', 'placeholder="1,3,5"')) +
    '<div class="life-actions">' + btn(tr('上移'), { action: 'life-editor-up' }) + btn(tr('下移'), { action: 'life-editor-down' }) + btn(tr('移除此项'), { action: 'life-editor-remove' }) + '</div></fieldset>';
}

export function renderRoutines({ state, ui, now = new Date() }) {
  const life = state.life, date = ui.lifeDate || localDate(now), current = date === localDate(now);
  const occurrences = current ? routineToday(life, now) : life.routines.flatMap(r => { const o = life.occurrences.find(o => o.id === r.id + ':' + date); return o ? [o] : []; });
  for (const o of life.occurrences.filter(o => o.date === date && !life.routines.some(r => r.id === o.routineId))) occurrences.push(o);
  const cards = occurrences.map(o => {
    const done = o.items.filter(i => i.status === 'done').length, skipped = o.items.filter(i => i.status === 'skipped').length;
    return '<div data-life-focus="' + esc(o.routineId) + '">' + panel({ title: esc(o.title + ' · ' + o.date), body: hint(done === o.items.length ? tr('全部完成 ✓') : done + ' / ' + o.items.length + ' ' + tr('完成') + (skipped ? ' ' + tr('· 跳过') + ' ' + skipped + ' ' + tr('项') : '')) +
      '<ol class="routine-steps">' + o.items.map((i, n) => {
        const locked = o.strict && o.items.slice(0, n).some(prev => prev.status === 'todo');
        const issue = i.status === 'todo' ? routineCompletionIssue(life, i, o.date) : null;
        const attrs = 'data-routine="' + esc(o.routineId) + '" data-date="' + esc(o.date) + '"';
        return '<li class="routine-step ' + i.status + '"><div><b>' + esc(i.title) + '</b>' + (i.note ? '<p>' + esc(i.note) + '</p>' : '') +
          '<span class="life-step-points">' + ('+' + points(i.rule?.baseUnits ?? i.pointsUnits ?? 0) + ' ' + tr('分')) + '</span>' + (issue && life.enabled ? '<p class="routine-reward-issue">' + esc(issue) + ' <a href="#/rewards">' + tr('前往心愿') + '</a></p>' : '') + '</div><div class="life-actions">' +
          (i.status === 'todo' ? btn(tr('完成'), { action: 'life-step-done', id: i.id, variant: 'primary', disabled: locked || !life.enabled || Boolean(issue), extra: attrs }) + btn(tr('跳过'), { action: 'life-step-skip', id: i.id, disabled: locked || !life.enabled, extra: attrs }) : '<span class="chip">' + (i.status === 'done' ? tr('已完成') : tr('已跳过')) + '</span>' + btn(tr('撤销'), { action: 'life-step-undo', id: i.id, extra: attrs })) + '</div></li>';
      }).join('') + '</ol>' }) + '</div>';
  }).join('');
  return '<div class="page-enter life-routines-page">' + pageHead({ title: tr('把日常一件件做好。'), lede: tr('按周期完成一次的小事，放进清单慢慢做好；需要安排时长或交给 AI 的任务，放在计划。') }) +
    '<div class="life-actions">' + (!life.enabled ? btn(tr('开启日常'), { action: 'life-enable', variant: 'primary' }) : '') + btn(tr('新建日常'), { action: 'life-routine-new', variant: 'primary' }) + btn(tr('管理'), { action: 'life-routines-manage' }) + btn(tr('回看日期'), { action: 'life-routine-history' }) + btn(tr('提醒设置'), { action: 'life-reminders' }) + '</div>' +
    (cards || hint(current ? tr('今天暂无到期项目。可以创建一张日常清单。') : tr('这一天没有已保存的日常快照。'))) + renderLifePanel(state, ui, now) + '</div>';
}

function routineEditorPanel(state, ui, now) {
  const life = state.life;
  const edit = life.routines.find(r => r.id === ui.lifePanel?.id);
  const form = '<form class="form-stack" data-form="life-routine" data-id="' + esc(edit?.id ?? '') + '">' +
    label(tr('日常清单名称'), input('title', edit?.title, 'text', 'required maxlength="80" placeholder="' + tr('例如：晚间护肤') + '"')) +
    '<div class="form-grid">' + label(tr('周期起始日期'), input('anchor', edit?.anchor ?? localDate(now), 'date', 'required')) +
    label(tr('提醒/窗口开始（可不填）'), input('start', edit?.start, 'time')) + '</div>' + label(tr('窗口结束（可跨午夜，可不填）'), input('end', edit?.end, 'time')) +
    '<label class="toggle-row"><input name="strict" type="checkbox"' + (edit?.strict ? ' checked' : '') + '> ' + tr('按顺序执行（前项完成或跳过才解锁）') + '</label>' +
    '<div data-life-items>' + (edit?.items ?? [{}]).map(itemEditor).join('') + '</div>' + btn(tr('添加步骤'), { action: 'life-editor-add' }) +
    hint(tr('每 N 天按起始日期固定计算；漏做不改变周期。编辑表与顺序从下一次日常生效，今天已生成的快照保留。每项积分在完成时记录，撤销时精确扣回。早睡早起为手动日常，不自动检测睡眠。')) +
    btn(edit ? tr('保存日常清单') : tr('创建日常清单'), { type: 'submit', variant: 'primary' }) + btn(tr('取消'), { action: 'life-panel-close' }) + '</form>';
  return form;
}
function routineManagePanel(state) {
  const life = state.life;
  const management = life.routines.map((r, n) => '<div class="routine-manage"><b>' + esc(r.title) + '</b><small>' + r.items.length + ' ' + tr('项 ·') + ' ' + (r.active ? tr('进行中') : tr('已暂停')) + '</small><div class="life-actions">' +
    btn(tr('编辑'), { action: 'life-routine-edit', id: r.id }) + btn(r.active ? tr('暂停') : tr('继续'), { action: 'life-routine-active', id: r.id }) +
    btn(tr('上移表'), { action: 'life-table-up', id: r.id, disabled: n === 0 }) + btn(tr('下移表'), { action: 'life-table-down', id: r.id, disabled: n === life.routines.length - 1 }) + btn(tr('删除表'), { action: 'life-routine-delete', id: r.id }) + '</div></div>').join('');
  return btn(tr('新建日常清单'), { action: 'life-routine-new', variant: 'primary' }) + (management || hint(tr('还没有日常清单。')));
}
