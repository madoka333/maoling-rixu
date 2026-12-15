import { language, tr } from '../i18n/index.js';
import { btn, esc, sheet, pageHead } from '../ui/components.js';
import { localDate } from '../core/date.js';
import { objectiveProgress, createProgressReader, effortContext } from '../domain/objectives.js';

export const amount = (n, metric) => metric === 'minutes' ? (Math.floor(n / 60) ? Math.floor(n / 60) + ' ' + tr('小时') : '') + (n % 60 ? (n >= 60 ? ' ' : '') + n % 60 + ' ' + tr('分钟') : n ? '' : tr('0 分钟')) : n + ' ' + tr('次');
export const goalTabs = route => '<nav class="objective-tabs" aria-label="' + tr('计划视图') + '"><a href="#/plans"' + (route === 'plans' ? ' aria-current="page"' : '') + '>' + tr('计划列表') + '</a><a href="#/goals"' + (route === 'goals' ? ' aria-current="page"' : '') + '>' + tr('目标推进') + '</a></nav>';
const field = (title, body) => '<label class="field"><span class="field-label">' + title + '</span>' + body + '</label>';
const input = (name, value = '', extra = '') => '<input class="input" name="' + name + '" value="' + esc(value ?? '') + '" ' + extra + '>';
const attrs = (g, c = '') => 'data-goal="' + esc(g) + '" data-child="' + esc(c) + '"';
const act = (text, action, g, c = '', rest = {}) => btn(text, { action, size: 'sm', extra: attrs(g, c), ...rest });
const meter = p => '<progress max="100" value="' + p.percent + '" aria-label="' + tr('有效达标进度') + ' ' + p.percent.toFixed(1) + '%"></progress>';
const goalState = p => p.goal.status === 'archived' ? tr('已归档') : p.goal.status === 'paused' ? tr('已暂停') : p.achieved ? tr('已达标') : tr('推进中');
export function objectiveSummary(state) {
  const p = objectiveProgress(state.objectives, state.objectives.primaryId);
  if (!p) return '';
  return '<section class="objective-summary"><div><span class="eyebrow">' + tr('FOCUS / 当前重点') + '</span><h3>' + esc(p.goal.title) + '</h3><p>' + amount(p.effective, p.goal.metric) + ' / ' + amount(p.target, p.goal.metric) + ' · ' + goalState(p) + '</p>' + meter(p) + '</div>' + act(tr('继续推进'), 'objective-open', p.goal.id) + '</section>';
}
function linkedPlansByChild(plans, goalId) {
  const parents = new Map(), byChild = new Map();
  for (const p of plans) {
    if (p.objectiveRef?.goalId === goalId) parents.set(p.id, p.objectiveRef);
  }
  // An execution can precede its parent in a backup. Direct links win.
  for (const p of plans) {
    const ref = p.objectiveRef ?? parents.get(p.sourceGoalId);
    if (ref?.goalId !== goalId) continue;
    if (!byChild.has(ref.childId)) byChild.set(ref.childId, []);
    byChild.get(ref.childId).push(p);
  }
  return byChild;
}
export function renderObjectives({ state, ui }) {
  const all = state.objectives.goals, visible = all.filter(g => ui.objectiveArchive ? g.status === 'archived' : g.status !== 'archived');
  const selected = visible.find(g => g.id === ui.objectiveId) ?? visible.find(g => g.id === state.objectives.primaryId) ?? visible[0];
  const progressFor = selected && createProgressReader(state.objectives);
  const selectedProgress = selected && progressFor(selected);
  const cards = visible.map(g => {
    const p = g === selected ? selectedProgress : progressFor(g);
    return '<button type="button" class="objective-pick' + (selected?.id === g.id ? ' active' : '') + '" data-action="objective-select" data-goal="' + esc(g.id) + '"><span>' + (g.id === state.objectives.primaryId ? tr('✦ 首页重点 ·') + ' ' : '') + goalState(p) + '</span><b>' + esc(g.title) + '</b><small>' + amount(p.effective, g.metric) + ' / ' + amount(p.target, g.metric) + '</small>' + meter(p) + '</button>';
  }).join('');
  let detail = '<section class="objective-empty"><h2>' + tr('把想做到的事，拆成可执行的小目标。') + '</h2><p>' + tr('每个小目标设置次数或时长额度；安排计划后，随时记录实际投入。') + '</p>' + act(tr('创建主目标'), 'objective-new', '') + '</section>';
  if (selected) {
    const g = selected, p = selectedProgress;
    const byChild = p.children.length ? linkedPlansByChild(state.plans, g.id) : new Map();
    const children = p.children.map(c => {
      const plans = byChild.get(c.id) ?? [], editable = g.status === 'active';
      return '<article class="objective-child"><div class="objective-child-head"><h3>' + esc(c.title) + '</h3><span class="chip">' + (c.achieved ? tr('已达标') : tr('推进中')) + '</span></div><p class="objective-child-count"><b>' + amount(c.effective, g.metric) + '</b> / ' + amount(c.target, g.metric) + '</p>' + meter(c) + '<p class="form-hint">' + tr('实际') + ' ' + amount(c.actual, g.metric) + ' ' + tr('· 超额') + ' ' + amount(c.extra, g.metric) + '</p>' + (c.note ? '<p>' + esc(c.note) + '</p>' : '') + '<div class="objective-actions">' + act(tr('安排计划'), 'objective-schedule', g.id, c.id, { disabled: !editable, variant: 'primary' }) + act(tr('关联已有计划'), 'objective-attach', g.id, c.id, { disabled: !editable }) + act(tr('记录投入'), 'objective-record-child', g.id, c.id, { disabled: !editable }) + act(tr('投入明细'), 'objective-log', g.id, c.id) + act(tr('编辑额度'), 'objective-child-edit', g.id, c.id) + act(tr('删除空目标'), 'objective-child-remove', g.id, c.id) + '</div>' +
        (plans.length ? '<details class="objective-plans"><summary>' + tr('关联计划 ·') + ' ' + plans.length + ' ' + tr('项') + '</summary>' + plans.slice(0, 100).map(plan => '<div><button class="btn btn-ghost" data-action="open-plan" data-id="' + esc(plan.id) + '">' + esc(plan.title) + '</button>' + btn(tr('记录投入'), { action: 'objective-record', id: plan.id, size: 'sm', disabled: !editable }) + '</div>').join('') + '</details>' : '<p class="form-hint">' + tr('尚未安排计划，安排本身不会增加目标进度。') + '</p>') + '</article>';
    }).join('');
    detail = '<section class="objective-detail"><div class="objective-hero"><div class="objective-ring" style="--objective-percent:' + p.percent + '%"><b>' + p.percent.toFixed(1) + '%</b><small>' + tr('有效达标进度') + '</small></div><div><span class="eyebrow">' + goalState(p) + (g.dueDate ? ' ' + tr('· 截止') + ' ' + esc(g.dueDate) : '') + '</span><h2>' + esc(g.title) + '</h2><p>' + esc(g.note) + '</p><p class="objective-total">' + amount(p.effective, g.metric) + ' / ' + amount(p.target, g.metric) + '</p><div class="objective-actions">' + act(tr('设为首页重点'), 'objective-primary', g.id, '', { disabled: g.status === 'archived' || state.objectives.primaryId === g.id }) + act(tr('编辑'), 'objective-edit', g.id) + act(g.status === 'paused' ? tr('恢复推进') : tr('暂停'), 'objective-status', g.id, '', { disabled: g.status === 'archived', extra: attrs(g.id) + ' data-value="' + (g.status === 'paused' ? 'active' : 'paused') + '"' }) + act(g.status === 'archived' ? tr('恢复目标') : tr('归档'), 'objective-status', g.id, '', { extra: attrs(g.id) + ' data-value="' + (g.status === 'archived' ? 'active' : 'archived') + '"' }) + '</div></div></div><div class="objective-metrics"><div><span>' + tr('实际累计') + '</span><b>' + amount(p.actual, g.metric) + '</b></div><div><span>' + tr('超额保留') + '</span><b>' + amount(p.extra, g.metric) + '</b></div><div><span>' + tr('小目标达标') + '</span><b>' + p.children.filter(c => c.achieved).length + ' / ' + p.children.length + '</b></div></div><p class="form-hint">' + tr('每个小目标分别达标；超额投入保留，不抵消其他项的缺口。目标达标后仍可继续记录。') + '</p><div class="objective-actions">' + act(tr('添加小目标'), 'objective-child-new', g.id, '', { variant: 'primary', disabled: g.status === 'archived' }) + act(tr('全部投入明细'), 'objective-log', g.id) + '</div><div class="objective-children">' + (children || '<p class="objective-empty">' + tr('先添加小目标并分配额度，总目标量会自动相加。') + '</p>') + '</div></section>';
  }
  return '<div class="page-enter">' + goalTabs('goals') + pageHead({ title: tr('把方向，拆成今天的行动。'), lede: tr('目标负责方向，计划安排执行，投入记录留下实际进展。'), actions: btn(tr('新建目标'), { action: 'objective-new', variant: 'primary', size: 'sm' }) }) + '<div class="objective-board"><aside><div class="objective-actions">' + btn(ui.objectiveArchive ? tr('查看进行中') : tr('已归档目标'), { action: 'objective-archives', size: 'sm' }) + '</div><div class="objective-list">' + (cards || '<p class="form-hint">' + tr('这里还没有目标。') + '</p>') + '</div></aside>' + detail + '</div></div>';
}
export function effortFields(state, plan, date, completing = false) {
  const c = plan && effortContext(state, plan, date);
  if (!c) return '';
  return '<section class="objective-effort-fields" data-effort-fields><span class="eyebrow">' + tr('推进目标') + '</span><h3>' + esc(c.goal.title + ' / ' + c.child.title) + '</h3><p class="form-hint">' + tr('这次计划已记录') + ' ' + amount(c.actual, c.goal.metric) + tr('。以下填写本次新增量，不重复累计已有记录。') + '</p>' + field(tr('本次新增') + (c.goal.metric === 'minutes' ? tr('投入（分钟）') : tr('完成次数')), input('effortUnits', c.canRecord ? !completing && c.goal.metric === 'count' ? 1 : c.defaultUnits : 0, 'type="number" min="' + (completing ? 0 : 1) + '" max="' + (c.goal.metric === 'minutes' ? 1440 : 100000) + '" step="1"' + (c.canRecord ? '' : ' disabled'))) + (!c.canRecord ? '<p class="form-hint">' + tr('目标已暂停或归档，本次不追加投入；仍可完成计划。') + '</p>' : '<p class="form-hint">' + (completing ? tr('目标投入独立累计，心愿积分按本次完成填写；撤销完成会保留投入。') : tr('只记录实际投入，不完成计划、不发心愿积分。')) + '</p>') + '</section>';
}
export function renderObjectiveSheet({ state, ui }) {
  const d = ui.sheet, g = state.objectives.goals.find(g => g.id === d.goalId), c = g?.children.find(c => c.id === d.childId);
  const footer = id => btn(tr('取消'), { action: 'close-sheet' }) + '<button type="submit" form="' + id + '" class="btn btn-primary">' + tr('保存') + '</button>';
  const error = '<div class="form-error" data-objective-error role="alert"></div>';
  if (d.type === 'objective-goal') {
    const locked = Boolean(g?.children.length);
    return sheet({ title: g ? tr('编辑主目标') : tr('新建主目标'), body: '<form id="objective-goal-form" class="form-stack" data-form="objective-goal">' + field(tr('主目标名称'), input('title', g?.title, 'required maxlength="80" placeholder="' + tr('例如：英语学习') + '"')) + field(tr('累计指标'), '<select class="input" name="metric"' + (locked ? ' disabled' : '') + '><option value="minutes"' + (g?.metric !== 'count' ? ' selected' : '') + '>' + tr('投入时长') + '</option><option value="count"' + (g?.metric === 'count' ? ' selected' : '') + '>' + tr('实际完成次数') + '</option></select>') + '<p class="form-hint">' + tr('所有小目标使用同一单位，总量由各项额度合计。已有小目标后不切换指标。') + '</p>' + field(tr('截止日期（可不填）'), input('dueDate', g?.dueDate, 'type="date"')) + field(tr('说明'), '<textarea class="input" name="note" maxlength="1000">' + esc(g?.note ?? '') + '</textarea>') + error + '</form>', footer: footer('objective-goal-form') });
  }
  if (d.type === 'objective-child') {
    const quota = g?.metric === 'minutes' ? '<div class="form-grid">' + field(tr('目标时长 · 小时'), input('hours', Math.floor((c?.target ?? 60) / 60), 'type="number" min="0" max="16666" step="1" required')) + field(tr('分钟'), input('minutes', (c?.target ?? 60) % 60, 'type="number" min="0" max="59" step="1" required')) + '</div>' : field(tr('目标次数'), input('target', c?.target ?? 1, 'type="number" min="1" max="1000000" step="1" required'));
    return sheet({ title: c ? tr('编辑小目标额度') : tr('添加小目标'), body: '<form id="objective-child-form" class="form-stack" data-form="objective-child">' + field(tr('小目标名称'), input('title', c?.title, 'required maxlength="80" placeholder="' + tr('例如：词汇巩固') + '"')) + quota + field(tr('说明'), '<textarea class="input" name="note" maxlength="1000">' + esc(c?.note ?? '') + '</textarea>') + '<p class="form-hint">' + tr('调整额度会重算达标进度，已经确认的实际投入保持原样。') + '</p>' + error + '</form>', footer: footer('objective-child-form') });
  }
  if (d.type === 'objective-record') {
    const p = state.plans.find(p => p.id === d.planId);
    return sheet({ title: tr('记录本次投入'), body: '<form id="objective-record-form" class="form-stack" data-form="objective-record" novalidate>' + '<p>' + esc(p?.title ?? tr('计划已删除')) + '</p>' + effortFields(state, p, d.date) + field(tr('备注（可不填）'), input('note', '', 'maxlength="1000"')) + error + '</form>', footer: footer('objective-record-form') });
  }
  if (d.type === 'objective-effort-edit') {
    const e = state.objectives.efforts.find(e => e.id === d.effortId);
    return sheet({ title: tr('修改投入记录'), body: '<form id="objective-effort-form" class="form-stack" data-form="objective-effort">' + '<p>' + esc(e?.planTitle ?? '') + ' · ' + esc(e?.childTitle ?? '') + '</p>' + field(tr('实际新增量（') + (e?.metric === 'minutes' ? tr('分钟') : tr('次')) + '）', input('units', e?.units, 'type="number" min="1" max="' + (e?.metric === 'minutes' ? 1440 : 100000) + '" step="1" required')) + field(tr('备注'), input('note', e?.note, 'maxlength="1000"')) + '<p class="form-hint">' + tr('仅修正这条投入，不改变计划完成状态和心愿积分。') + '</p>' + error + '</form>', footer: footer('objective-effort-form') });
  }
  if (d.type === 'objective-attach' || d.type === 'objective-pick-plan') {
    const plans = d.type === 'objective-pick-plan'
      ? linkedPlansByChild(state.plans, d.goalId).get(d.childId) ?? []
      : state.plans.filter(p => !p.sourceGoalId);
    return sheet({ title: d.type === 'objective-attach' ? tr('关联已有计划') : tr('选择本次执行的计划'), body: '<p class="form-hint">' + tr('关联不会补记过去的完成；投入从你确认记录时开始。已有投入的计划保持原归属。') + '</p><div class="form-stack">' + (plans.map(p => btn(p.title, { action: d.type === 'objective-attach' ? 'objective-attach-confirm' : 'objective-record', id: p.id, extra: attrs(d.goalId, d.childId) })).join('') || '<p>' + tr('还没有可选择的计划，先安排一次行动。') + '</p>') + '</div>', footer: btn(tr('关闭'), { action: 'close-sheet' }) });
  }
  if (d.type === 'objective-log') {
    const rows = state.objectives.efforts.filter(e => e.goalId === d.goalId && (!d.childId || e.childId === d.childId)).slice().sort((a, b) => b.at - a.at), limit = d.limit ?? 50;
    return sheet({ title: tr('投入明细'), body: '<p class="form-hint">' + tr('实际投入独立保留；撤销或修改会重新计算目标进度。') + '</p><div class="objective-log">' + (rows.slice(0, limit).map(e => '<article><div><b>' + esc(e.planTitle) + '</b><small>' + esc(e.childTitle) + ' · ' + esc(new Date(e.at).toLocaleString(language())) + '</small><p>' + esc(e.note) + '</p></div><strong>' + amount(e.units, e.metric) + (e.active ? '' : ' ' + tr('· 已撤销')) + '</strong><div>' + btn(tr('修改'), { action: 'objective-effort-edit', id: e.id, size: 'sm', disabled: !e.active }) + btn(tr('撤销投入'), { action: 'objective-effort-void', id: e.id, size: 'sm', disabled: !e.active }) + '</div></article>').join('') || '<p>' + tr('尚无投入记录。') + '</p>') + '</div>' + (rows.length > limit ? btn(tr('继续显示'), { action: 'objective-log-more' }) : ''), footer: btn(tr('关闭'), { action: 'close-sheet' }) });
  }
  return '';
}
