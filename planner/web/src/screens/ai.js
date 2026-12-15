import { tr } from '../i18n/index.js';
import { localDate, isSeriesActive, selectAiContextPlans } from '../index.js';
import { renderDestination, requestTarget } from '../ui/ai-destination.js';
import { pageHead, empty, btn, chip, esc } from '../ui/components.js';
import { humanDuration, decisionWhen, shortDateTime, addMinutes } from '../ui/format.js';

function contextInfo(ctx) {
  try {
    const built = ctx.app.ai.previewContext({ includeMemos: ctx.ui.ai.includeMemos });
    return { ...built, error: null };
  } catch (e) {
    return { stats: null, error: { code: e.code || 'ERROR', message: e.message || tr('无法读取计划') } };
  }
}

function statusOf(ctx, decision) {
  return decision ? (decision.appliedAt ? 'applied' : ctx.app.decisions.isStale(decision) ? 'stale' : 'fresh') : 'none';
}

function planTitle(state, id) {
  return state.plans.find(p => p.id === id)?.title || tr('已删除的计划');
}

function timeText(item) {
  return shortD(item.suggested_date) + ' ' + item.suggested_start + '–' + addMinutes(item.suggested_start, item.duration_min);
}

function shortD(date) {
  return date.slice(5).replace('-', '.');
}

function renderEmpty({ title, body, action, iconName = 'ai' }) {
  return '<div class="ai-setup">' + empty({ iconName, title, body, action }) + '</div>';
}

function renderError(ui) {
  const error = ui.ai.error;
  if (!error) return '';
  const raw = ui.ai.errorRaw;
  return '<div class="ai-error" role="alert"><div class="error-title">' + esc(error.message || tr('请求失败')) + '</div>' +
    (error.code ? '<div class="mono tiny dim" style="margin-top:3px">' + esc(error.code) + '</div>' : '') +
    (raw ? '<details><summary class="mono tiny">' + tr('查看原始响应') + '</summary><pre data-raw-response>' + esc(raw) + '</pre></details>' : '') +
    '<div class="row" style="margin-top:8px">' +
    btn(tr('去设置'), { action: 'go-settings', size: 'sm', variant: 'quiet' }) + '</div></div>';
}

function renderLoading() {
  return '<section class="panel ai-loading-card"><div class="eyebrow accent">' + tr('正在生成建议') + '</div>' +
    '<h3>' + tr('正在为今天安排时间') + '</h3>' +
    '<p>' + tr('生成可能需要一些时间。取消会停止等待，已经发送的内容无法收回。') + '</p>' +
    '<div class="loading-line"></div><div class="stack-sm">' +
    '<div class="skeleton" style="height:34px;width:72%"></div>' +
    '<div class="skeleton" style="height:16px;width:94%"></div>' +
    '<div class="skeleton" style="height:16px;width:80%"></div>' +
    '<div class="skeleton" style="height:48px;width:100%"></div></div>' +
    '<div class="cancel-row"><button type="button" class="btn btn-quiet btn-sm" data-action="cancel-ai">' + tr('取消') + '</button></div></section>';
}

function renderDossier(ctx, decision, status, options = {}) {
  const { state, ui } = ctx;
  const allowApply = options.allowApply !== false;
  const result = decision.result;
  const rejected = [...(ui.ai.rejected || [])];
  if (ui.ai.preview?.rejected) rejected.push(...ui.ai.preview.rejected);
  const preview = ui.ai.preview;
  const hasOrder = result.order && result.order.length > 0;
  const canApply = allowApply && status === 'fresh' && hasOrder;
  const applied = status === 'applied';
  const undo = ui.lastUndo && ui.lastUndo.decisionId === decision.id ? ui.lastUndo : null;
  const conflicts = preview?.conflicts || [];
  const changes = preview?.changes || [];

  const orderHtml = result.order.map((item, index) => {
    const plan = state.plans.find(p => p.id === item.plan_id);
    const before = plan ? (plan.date && plan.start ? shortD(plan.date) + ' ' + plan.start + ' · ' + humanDuration(plan.durationMin) : tr('无规划')) : tr('原计划已删除');
    return '<div class="order-row">' +
      '<div class="order-rank">' + String(index + 1).padStart(2, '0') + '</div>' +
      '<div class="order-main"><div class="order-title">' + esc(planTitle(state, item.plan_id)) + '</div>' +
      '<div class="order-times"><span>' + esc(before) + '</span><span class="arrow">→</span><span>' + esc(timeText(item)) + '</span></div>' +
      (item.why ? '<div class="order-why">' + esc(item.why) + '</div>' : '') +
      '</div></div>';
  }).join('');

  const deferHtml = result.defer && result.defer.length
    ? '<div class="dossier-section"><div class="dossier-label">' + tr('可以推迟') + '</div><ul class="defer-list">' +
      result.defer.map(d => '<li>' + esc(planTitle(state, d.plan_id)) + (d.reason ? '：' + esc(d.reason) : '') + '</li>').join('') + '</ul></div>' : '';

  const warningHtml = result.warnings && result.warnings.length
    ? '<div class="dossier-section"><div class="dossier-label">' + tr('注意事项') + '</div><ul class="warning-list">' +
      result.warnings.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul></div>' : '';

  const rejectedHtml = rejected.length
    ? '<details class="rejected-list"><summary>' + tr('本轮丢弃') + ' ' + rejected.length + ' ' + tr('条建议 / 查看原因') + '</summary><ul>' +
      rejected.map(r => '<li><b class="mono">' + esc(r.planId || 'unknown') + '</b> — ' + esc(r.reason || tr('格式无效')) + '</li>').join('') + '</ul></details>' : '';

  const next = result.next_action;
  const nextHtml = next
    ? '<div class="next-action-box"><div class="label">' + tr('先做这一步') + '</div>' +
      '<div class="action">' + esc(next.action) + '</div>' +
      '<div class="plan">' + esc(planTitle(state, next.plan_id)) + ' ' + tr('· 先做') + ' ' + next.minutes + ' ' + tr('分钟') + '</div>' +
      '<div class="note">' + tr('这') + ' ' + next.minutes + ' ' + tr('分钟用来开始任务，未计入下方的建议时段。') + '</div></div>' : '';

  const statusChips = [];
  if (applied) statusChips.push(chip(tr('已按建议调整时间'), 'ok'));
  else if (status === 'stale') statusChips.push(chip(tr('计划已变化'), 'warn'));
  if (conflicts.length) statusChips.push(chip(conflicts.length + ' ' + tr('处时间冲突'), 'crit'));
  if (ui.ai.preview?.changes?.length) statusChips.push(chip(preview.changes.length + ' ' + tr('项待调整'), 'accent'));

  let actions = '';
  if (canApply) actions += btn(tr('核对并调整时间'), { action: 'apply-preview', variant: 'primary', iconName: 'clock' });
  if (applied && undo) actions += btn(tr('撤回这次调整'), { action: 'undo-decision', id: undo.token, variant: 'ghost', iconName: 'undo' });
  actions += btn(tr('复制建议'), { action: 'copy-decision', id: decision.id, variant: 'quiet', iconName: 'copy' });

  return '<article class="dossier">' +
    '<div class="dossier-top"><div class="dossier-meta"><div class="dossier-kicker">' + tr('AI 建议') + '</div>' +
    '<div class="dossier-sub">' + tr('生成于') + ' ' + esc(decisionWhen(decision.createdAt)) + ' · ' + esc(decision.model || 'model') + '</div></div>' +
    '<div class="stamp" aria-label="' + tr('已生成') + '">' + tr('日序') + '<br>' + tr('建议') + '</div></div>' +
    '<div class="dossier-body">' +
    '<h2 class="verdict">' + esc(result.verdict) + '</h2>' +
    (result.summary ? '<p class="dossier-summary">' + esc(result.summary) + '</p>' : '') +
    (statusChips.length ? '<div class="tag-row" style="margin-top:10px">' + statusChips.join('') + '</div>' : '') +
    nextHtml +
    (orderHtml ? '<div class="dossier-section"><div class="dossier-label">' + tr('建议顺序') + '</div><div class="order-list">' + orderHtml + '</div></div>' : '') +
    warningHtml + deferHtml + rejectedHtml +
    (preview && preview.changes?.length ? '<div class="dossier-section"><div class="dossier-label">' + tr('待确认的改动') + '</div><div class="confirm-list">' +
      preview.changes.map(c => '<div class="confirm-item"><span class="title">' + esc(c.title) + '</span><span class="times">' + esc(c.before.start || tr('无规划')) + ' → <b>' + esc(c.after.start) + '</b></span></div>').join('') +
      '</div></div>' : '') +
    (status === 'stale' ? '<p class="dossier-note">' + tr('计划、备忘、课表或日期已变化。请核对下方的发送范围，重新生成建议。') + '</p>' : '') +
    (status === 'fresh' && !hasOrder ? '<p class="dossier-note">' + tr('没有可应用的时间建议，计划保持原样。') + '</p>' : '') +
    (applied ? '<p class="dossier-note">' + tr('已按建议调整时间。若之后又编辑了相关计划，撤回会被拒绝，以保护新修改。') + '</p>' : '') +
    '<div class="dossier-status">' + (status === 'fresh' ? chip(tr('未应用'), '') : applied ? chip(tr('已应用'), 'ok') : chip(tr('已过期'), 'warn')) +
    '<span class="spacer"></span><span class="mono tiny dim">' + esc(shortDateTime(decision.createdAt)) + '</span></div>' +
    '<div class="dossier-actions">' + actions + '</div>' +
    '</div></article>';
}

function renderHistory(ctx, currentId) {
  const decisions = ctx.state.decisions.slice(0, 4);
  if (decisions.length < 2) return '';
  return '<section class="ai-history"><div class="section-head"><h2>' + tr('最近的建议') + '</h2><span class="sub">HISTORY</span></div>' +
    '<div class="history-list">' + decisions.map(d => {
      const status = statusOf(ctx, d);
      return '<button type="button" class="history-row" data-action="view-decision" data-id="' + esc(d.id) + '">' +
        '<div class="history-main"><div class="history-verdict">' + esc(d.result.verdict) + '</div>' +
        '<div class="history-meta">' + decisionWhen(d.createdAt) + ' · ' + (d.appliedAt ? tr('已应用') : status === 'stale' ? tr('已过期') : tr('未应用')) + '</div></div>' +
        '<span class="history-time">' + (d.id === currentId ? tr('当前') : tr('查看')) + '</span></button>';
    }).join('') + '</div></section>';
}

function renderReading({ context, stats }) {
  const todo = context.plans.filter(p => p.status === 'todo')
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.start || '').localeCompare(b.start || ''));
  const plans = todo.slice(0, 3);
  const more = todo.length - plans.length;
  const courses = [context.term && tr('学期'), context.schedule && tr('作息'), stats.courseCount && stats.courseCount + ' ' + tr('门课程')].filter(Boolean);
  return '<div class="ai-reading"><div class="dossier-label">' + stats.todoCount + ' ' + tr('项待办') +
    (stats.completedTodayCount ? ' · ' + stats.completedTodayCount + ' ' + tr('项今日完成') : '') + '</div>' +
    plans.map(p => '<div class="reading-row"><span class="reading-time">' +
      esc(p.date && p.start ? shortD(p.date) + ' ' + p.start : tr('今天 · 待安排')) + '</span>' +
      '<span class="reading-title">' + esc(p.title) + '</span></div>').join('') +
    '<p class="reading-note">' + (more ? tr('还有') + ' ' + more + ' ' + tr('项待办。') : '') +
    (stats.omittedUnscheduled ? tr('另有') + ' ' + stats.omittedUnscheduled + ' ' + tr('项无规划待办未纳入。') : '') +
    tr('含计划备注、时间、优先级、编号、日期和时区。') +
    (courses.length ? tr('另含') + courses.join('、') + '。' : '') +
    tr('不附带课程地点或账本数据。') + '</p></div>';
}

function renderScope(state, ui, info, current) {
  const { stats, context } = info;
  const memoInfo = !ui.ai.includeMemos ? tr('默认不发送备忘') : tr('已选入') + ' ' + stats.memoCount + ' ' + tr('条备忘') +
    (stats.omittedMemos ? tr('，另有') + ' ' + stats.omittedMemos + ' ' + tr('条超出长度限制') : '');
  return '<section class="panel ai-scope" aria-labelledby="ai-scope-title">' +
    '<div class="ai-scope-overview"><h2 id="ai-scope-title">' + (current ? tr('重新生成前核对') : tr('本次发送给')) + '</h2>' +
    renderDestination(state.settings) + renderReading(info) + '</div>' +
    '<div class="ai-scope-controls">' +
    '<label class="ai-scope-choice"><input id="include-ai-memos" type="checkbox"' + (ui.ai.includeMemos ? ' checked' : '') + '>' +
    '<span>' + tr('仅本次附上置顶和近 7 天更新的备忘') + '<small aria-live="polite">' + memoInfo + '</small></span></label>' +
    '<details class="ai-scope-data"><summary>' + tr('查看将发送的个人数据') + '</summary>' +
    '<p>' + tr('发送时会刷新当前时间。密钥只用于服务验证，不在下方数据中。') + '</p>' +
    '<pre tabindex="0" dir="auto" data-send-preview>' + esc(JSON.stringify(context, null, 2)) + '</pre></details>' +
    '<div class="generate-actions">' +
    btn(ui.ai.error ? tr('重新尝试') : current ? tr('重新生成') : tr('生成今日建议'),
      { action: 'generate-ai', variant: 'primary', size: 'lg', iconName: current ? 'refresh' : 'ai' }) +
    '</div><p class="ai-send-note">' + tr('点击后才会发送，服务商可能留存数据并收费。') + '</p></div></section>';
}

function generationBlocker(configured, allOpen, scope, info) {
  if (!configured) return {
    iconName: 'key', title: tr('先接通一个 AI 服务'),
    body: tr('请填写兼容接口的 HTTPS 地址和模型名，按需提供密钥。'),
    action: btn(tr('去设置 AI 服务'), { action: 'go-settings', variant: 'primary', iconName: 'settings' })
  };
  if (!allOpen.length) return {
    iconName: 'inbox', title: tr('没有待办计划'),
    body: tr('先写下想做的事，再来安排时间。'),
    action: btn(tr('写一个计划'), { action: 'new-plan', variant: 'primary', iconName: 'plus' })
  };
  if (!scope.stats.todoCount) return {
    iconName: 'inbox', title: tr('暂无参与 AI 规划的待办'),
    body: (scope.stats.omittedUnscheduled ? tr('有') + ' ' + scope.stats.omittedUnscheduled + ' ' + tr('项无规划待办尚未纳入今天。') : '') +
      tr('打开无规划计划并勾选「今天需要完成」，即可纳入建议。'),
    action: btn(tr('去计划里勾选'), { action: 'go-plans', variant: 'primary', iconName: 'plans' })
  };
  if (info.error) return {
    iconName: 'alert',
    title: info.error.code === 'CONTEXT_TOO_LARGE' ? tr('计划内容超出长度限制') : tr('暂时无法读取计划'),
    body: esc(info.error.message),
    action: btn(tr('去精简计划'), { action: 'go-plans', variant: 'ghost' })
  };
  return null;
}

export function renderAi(ctx) {
  const { state, ui, now } = ctx;
  const configured = Boolean(state.settings.model && requestTarget(state.settings));
  const current = state.decisions.find(d => d.id === ui.ai.decisionId) || state.decisions[0] || null;
  const header = pageHead({
    title: tr('AI 建议'),
    className: current ? 'ai-compact-head' : 'ai-scope-header',
    lede: current ? '' : tr('生成建议后，确认才会调整计划。')
  });
  ui.ai.review = null;
  if (ui.ai.busy) return '<div class="page-enter">' + header + renderLoading() + '</div>';
  const today = localDate(now);
  const allOpen = state.plans.filter(p => p.status === 'todo'
    && ((p.repeat ?? 'none') === 'none' || isSeriesActive(p, today)));
  const scope = selectAiContextPlans(state.plans, now);
  const info = configured && scope.stats.todoCount ? contextInfo(ctx) : { error: null };
  const blocker = generationBlocker(configured, allOpen, scope, info);
  if (!blocker) ui.ai.review = info.review;
  const dossier = current ? renderDossier(ctx, current, statusOf(ctx, current), { allowApply: scope.stats.todoCount > 0 }) : '';
  const controls = !blocker ? renderScope(state, ui, info, current) : !current ? renderEmpty(blocker) :
    '<div class="ai-browse-note"><p>' + blocker.title + '。' + blocker.body + tr('仍可查看或复制已有建议。') + '</p>' + blocker.action + '</div>';

  return '<div class="page-enter">' + header + renderError(ui) + dossier + controls + renderHistory(ctx, current?.id) + '</div>';
}

export function decisionToText(decision, state) {
  const lines = [tr('猫铃日序 · AI 建议'), decisionWhen(decision.createdAt), '', decision.result.verdict, decision.result.summary || '', ''];
  decision.result.order.forEach((item, i) => {
    lines.push((i + 1) + '. ' + planTitle(state, item.plan_id) + ' — ' + timeText(item) + (item.why ? '：' + item.why : ''));
  });
  if (decision.result.warnings?.length) {
    lines.push('', tr('风险：'), ...decision.result.warnings.map(w => '- ' + w));
  }
  return lines.join('\n');
}
