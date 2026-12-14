import { localDate, isSeriesActive, selectAiContextPlans } from '../index.js';
import { icon } from '../ui/icons.js';
import { pageHead, empty, btn, chip, esc, privacyLine } from '../ui/components.js';
import { humanDuration, dateCn, decisionWhen, shortDateTime, planWhen, addMinutes } from '../ui/format.js';

function contextInfo(ctx) {
  try {
    const built = ctx.app.ai.previewContext();
    return { stats: built.stats, error: null };
  } catch (e) {
    return { stats: null, error: { code: e.code || 'ERROR', message: e.message || '无法读取计划' } };
  }
}

function statusOf(ctx, decision) {
  return decision ? (decision.appliedAt ? 'applied' : ctx.app.decisions.isStale(decision) ? 'stale' : 'fresh') : 'none';
}

function planTitle(state, id) {
  return state.plans.find(p => p.id === id)?.title || '已删除的计划';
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
  return '<div class="ai-error" role="alert"><div class="error-title">' + esc(error.message || '请求失败') + '</div>' +
    (error.code ? '<div class="mono tiny dim" style="margin-top:3px">' + esc(error.code) + '</div>' : '') +
    (raw ? '<details><summary class="mono tiny">查看原始响应</summary><pre data-raw-response>' + esc(raw) + '</pre></details>' : '') +
    '<div class="row" style="margin-top:8px">' + btn('重试', { action: 'generate-ai', size: 'sm' }) +
    btn('去设置', { action: 'go-settings', size: 'sm', variant: 'quiet' }) + '</div></div>';
}

function renderLoading() {
  return '<section class="panel ai-loading-card"><div class="eyebrow accent">DECISION IN PROGRESS</div>' +
    '<h3>正在读你的计划，排一个今天做得完的顺序。</h3>' +
    '<p>把本次纳入的计划和今日已完成放在一起比较，可能需要十几秒。</p>' +
    '<div class="loading-line"></div><div class="stack-sm">' +
    '<div class="skeleton" style="height:34px;width:72%"></div>' +
    '<div class="skeleton" style="height:16px;width:94%"></div>' +
    '<div class="skeleton" style="height:16px;width:80%"></div>' +
    '<div class="skeleton" style="height:48px;width:100%"></div></div>' +
    '<div class="cancel-row"><button type="button" class="btn btn-quiet btn-sm" data-action="cancel-ai">取消</button></div></section>';
}

function renderDossier(ctx, decision, status, options = {}) {
  const { state, ui, now } = ctx;
  const allowApply = options.allowApply !== false;
  const allowGenerate = options.allowGenerate !== false;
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
    const before = plan ? (plan.date && plan.start ? shortD(plan.date) + ' ' + plan.start + ' · ' + humanDuration(plan.durationMin) : '无规划') : '原计划已删除';
    return '<div class="order-row">' +
      '<div class="order-rank">' + String(index + 1).padStart(2, '0') + '</div>' +
      '<div class="order-main"><div class="order-title">' + esc(planTitle(state, item.plan_id)) + '</div>' +
      '<div class="order-times"><span>' + esc(before) + '</span><span class="arrow">→</span><span>' + esc(timeText(item)) + '</span></div>' +
      (item.why ? '<div class="order-why">' + esc(item.why) + '</div>' : '') +
      '</div></div>';
  }).join('');

  const deferHtml = result.defer && result.defer.length
    ? '<div class="dossier-section"><div class="dossier-label">可以放下 / DEFER</div><ul class="defer-list">' +
      result.defer.map(d => '<li>' + esc(planTitle(state, d.plan_id)) + (d.reason ? '：' + esc(d.reason) : '') + '</li>').join('') + '</ul></div>' : '';

  const warningHtml = result.warnings && result.warnings.length
    ? '<div class="dossier-section"><div class="dossier-label">风险 / WATCH</div><ul class="warning-list">' +
      result.warnings.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul></div>' : '';

  const rejectedHtml = rejected.length
    ? '<details class="rejected-list"><summary>本轮丢弃 ' + rejected.length + ' 条建议 / 查看原因</summary><ul>' +
      rejected.map(r => '<li><b class="mono">' + esc(r.planId || 'unknown') + '</b> — ' + esc(r.reason || '格式无效') + '</li>').join('') + '</ul></details>' : '';

  const next = result.next_action;
  const nextHtml = next
    ? '<div class="next-action-box"><div class="label">FIRST MOVE / 先做这一步</div>' +
      '<div class="action">' + esc(next.action) + '</div>' +
      '<div class="plan">' + esc(planTitle(state, next.plan_id)) + ' · 先做 ' + next.minutes + ' 分钟</div>' +
      '<div class="note">这 ' + next.minutes + ' 分钟用来打开任务，不计入 ORDER 的建议时段；完成后再按 ORDER 继续。</div></div>' : '';

  const statusChips = [];
  if (applied) statusChips.push(chip('已按建议调整时间', 'ok'));
  else if (status === 'stale') statusChips.push(chip('计划已变化', 'warn'));
  if (conflicts.length) statusChips.push(chip(conflicts.length + ' 处时间冲突', 'crit'));
  if (ui.ai.preview?.changes?.length) statusChips.push(chip(preview.changes.length + ' 项待调整', 'accent'));

  let actions = '';
  if (canApply) {
    actions += btn('核对并调整时间', { action: 'apply-preview', variant: 'primary', iconName: 'clock' });
    if (allowGenerate) actions += btn('重新生成', { action: 'generate-ai', variant: 'ghost' });
  } else if (applied) {
    actions += undo ? btn('撤回这次应用', { action: 'undo-decision', id: undo.token, variant: 'ghost', iconName: 'undo' }) : '';
    if (allowGenerate) actions += btn('重新裁决', { action: 'generate-ai', variant: 'primary' });
  } else if (status === 'stale') {
    if (allowGenerate) actions += btn('计划已变，重新裁决', { action: 'generate-ai', variant: 'primary', iconName: 'refresh' });
  } else if (allowGenerate) {
    actions += btn('重新生成', { action: 'generate-ai', variant: 'ghost' });
  }
  actions += btn('复制裁决', { action: 'copy-decision', id: decision.id, variant: 'quiet', iconName: 'copy' });

  return '<article class="dossier">' +
    '<div class="dossier-top"><div class="dossier-meta"><div class="dossier-kicker">DECISION / AI 裁决</div>' +
    '<div class="dossier-sub">生成于 ' + esc(decisionWhen(decision.createdAt)) + ' · ' + esc(decision.model || 'model') + '</div></div>' +
    '<div class="stamp" aria-label="已裁决">日序<br>建议</div></div>' +
    '<div class="dossier-body">' +
    '<h2 class="verdict">' + esc(result.verdict) + '</h2>' +
    (result.summary ? '<p class="dossier-summary">' + esc(result.summary) + '</p>' : '') +
    (canApply ? '<div class="dossier-quick">' + btn('核对时间建议', { action: 'apply-preview', variant: 'ghost', size: 'sm', iconName: 'clock' }) + '</div>' : '') +
    (statusChips.length ? '<div class="tag-row" style="margin-top:10px">' + statusChips.join('') + '</div>' : '') +
    nextHtml +
    (orderHtml ? '<div class="dossier-section"><div class="dossier-label">顺序 / ORDER</div><div class="order-list">' + orderHtml + '</div></div>' : '') +
    warningHtml + deferHtml + rejectedHtml +
    (preview && preview.changes?.length ? '<div class="dossier-section"><div class="dossier-label">待应用改动 / CHANGES</div><div class="confirm-list">' +
      preview.changes.map(c => '<div class="confirm-item"><span class="title">' + esc(c.title) + '</span><span class="times">' + esc(c.before.start || '无规划') + ' → <b>' + esc(c.after.start) + '</b></span></div>').join('') +
      '</div></div>' : '') +
    (status === 'stale' ? '<p class="dossier-note">生成之后计划或备忘发生了变化。旧建议不再自动应用，请重新裁决。</p>' : '') +
    (status === 'fresh' && !hasOrder ? '<p class="dossier-note">本轮没有可应用的时间建议；未纳入今天或不合法的引用已被丢弃，计划未被修改。</p>' : '') +
    (applied ? '<p class="dossier-note">已按建议调整时间。若之后又编辑了相关计划，撤回会被拒绝，以保护新修改。</p>' : '') +
    '<div class="dossier-status">' + (status === 'fresh' ? chip('未应用', '') : applied ? chip('已应用', 'ok') : chip('已过期', 'warn')) +
    '<span class="spacer"></span><span class="mono tiny dim">' + esc(shortDateTime(decision.createdAt)) + '</span></div>' +
    '<div class="dossier-actions">' + actions + '</div>' +
    '</div></article>';
}

function renderHistory(ctx, currentId) {
  const decisions = ctx.state.decisions.slice(0, 4);
  if (decisions.length < 2) return '';
  return '<section class="ai-history"><div class="section-head"><h2>最近的裁决</h2><span class="sub">HISTORY</span></div>' +
    '<div class="history-list">' + decisions.map(d => {
      const status = statusOf(ctx, d);
      return '<button type="button" class="history-row" data-action="view-decision" data-id="' + esc(d.id) + '">' +
        '<div class="history-main"><div class="history-verdict">' + esc(d.result.verdict) + '</div>' +
        '<div class="history-meta">' + decisionWhen(d.createdAt) + ' · ' + (d.appliedAt ? '已应用' : status === 'stale' ? '已过期' : '未应用') + '</div></div>' +
        '<span class="history-time">' + (d.id === currentId ? '当前' : '查看') + '</span></button>';
    }).join('') + '</div></section>';
}

function renderReading(state, current, busy, scope) {
  if (current || busy) return '';
  const all = scope.plans.filter(p => p.status === 'todo')
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.start || '').localeCompare(b.start || ''));
  const plans = all.slice(0, 3);
  if (!plans.length) return '';
  const more = all.length - plans.length;
  const omitted = scope.stats.omittedUnscheduled;
  return '<div class="ai-reading"><div class="dossier-label">读取范围 / CONTEXT</div>' +
    plans.map(p => '<div class="reading-row"><span class="reading-time">' + esc(p.date && p.start ? p.date.slice(5).replace('-', '.') + ' ' + p.start : '今天 · 无规划') + '</span>' +
      '<span class="reading-title">' + esc(p.title) + '</span></div>').join('') +
    '<p class="reading-note">本次纳入 ' + all.length + ' 项待办' +
    (scope.stats.completedTodayCount ? ' + ' + scope.stats.completedTodayCount + ' 项今日完成' : '') +
    '；这里列出 ' + plans.length + ' 项' + (more > 0 ? '，另有 ' + more + ' 项未展开' : '') + '。' +
    (omitted ? '另有 ' + omitted + ' 项无规划待办未纳入，不会发送。' : '') +
    '置顶和近七日备忘按预算加入。</p></div>';
}

export function renderAi(ctx) {
  const { state, ui, app, now } = ctx;
  const configured = Boolean(state.settings.apiBaseUrl && state.settings.model);
  const today = localDate(now);
  const allOpen = state.plans.filter(p => p.status === 'todo'
    && ((p.repeat ?? 'none') === 'none' || isSeriesActive(p, today)));
  const scope = selectAiContextPlans(state.plans, now);
  const aiTodo = scope.plans.filter(p => p.status === 'todo');
  const info = aiTodo.length ? contextInfo(ctx) : { stats: scope.stats, error: null };
  const current = state.decisions.find(d => d.id === ui.ai.decisionId) || state.decisions[0] || null;
  const status = statusOf(ctx, current);

  const compact = Boolean(current && !ui.ai.busy);
  const header = compact
    ? pageHead({ title: '今日裁决。', className: 'ai-compact-head' })
    : pageHead({
      eyebrow: 'DECISION / AI 裁决',
      title: '把计划交给一次判断。',
      lede: '不是聊天，是一份可执行的裁决：先做什么、按什么顺序、建议什么时间、哪些可以放下。'
    });

  let content = '';
  if (compact) {
    const canGenerate = configured && aiTodo.length > 0 && !info.error;
    const browse = canGenerate
      ? '<div class="ai-privacy compact"><span class="mono">PRIVACY</span><p>本次发送 ' + info.stats.planCount + ' 项计划（' +
        info.stats.todoCount + ' 项待办 + ' + info.stats.completedTodayCount + ' 项今日完成）' +
        (scope.stats.omittedUnscheduled ? ' · 另有 ' + scope.stats.omittedUnscheduled + ' 项无规划待办未纳入' : '') +
        ' · Key 仅在本机，不写入备份。</p></div>'
      : '<div class="ai-browse-note"><span class="mono">BROWSE</span><p>' +
        (!configured ? 'AI 服务未配置；可以浏览、复制或撤回已有裁决，配置后才能生成新的。'
          : !allOpen.length ? '当前没有待办计划；可以浏览、复制或撤回已有裁决，写下新计划后才能生成新的。'
            : !aiTodo.length ? '当前有 ' + scope.stats.omittedUnscheduled + ' 项无规划待办未纳入今天；去勾选「今天需要完成」后再生成。'
              : '这次上下文暂时不可用；可以浏览和复制已有裁决。') + '</p>' +
        (!configured ? btn('去设置 AI 服务', { action: 'go-settings', variant: 'ghost', size: 'sm', iconName: 'settings' })
          : !allOpen.length ? btn('写一个计划', { action: 'new-plan', variant: 'ghost', size: 'sm', iconName: 'plus' })
            : !aiTodo.length ? btn('去计划里勾选', { action: 'go-plans', variant: 'ghost', size: 'sm', iconName: 'plans' })
              : btn('去精简计划', { action: 'go-plans', variant: 'ghost', size: 'sm' })) + '</div>';
    content = renderError(ui) + renderDossier(ctx, current, status, {
      allowApply: aiTodo.length > 0,
      allowGenerate: canGenerate
    }) + browse + renderHistory(ctx, current.id);
  } else if (!configured) {
    content = renderEmpty({
      iconName: 'key',
      title: '先接通一个 AI 服务',
      body: '填入兼容接口的 HTTPS 地址和模型名，按需提供密钥。只有你发起操作时才会连接该服务。',
      action: btn('去设置 AI 服务', { action: 'go-settings', variant: 'primary', iconName: 'settings' })
    });
  } else if (!allOpen.length) {
    content = renderEmpty({
      iconName: 'inbox',
      title: '没有待办计划，暂时不需要裁决',
      body: '先写下至少一件要做的事。AI 只根据你真实的计划做判断，不会凭空编造。',
      action: btn('写一个计划', { action: 'new-plan', variant: 'primary', iconName: 'plus' })
    });
  } else if (!aiTodo.length) {
    const omitted = scope.stats.omittedUnscheduled;
    content = renderEmpty({
      iconName: 'inbox',
      title: '暂无参与 AI 规划的待办',
      body: omitted
        ? '有 ' + omitted + ' 项无规划待办尚未纳入今天。打开计划并勾选「今天需要完成」，它们才会进入 AI 裁决；其余内容不会发送。'
        : '当前待办没有参与今天的 AI 规划。打开无规划计划并勾选「今天需要完成」，它们才会进入 AI 裁决。',
      action: btn('去计划里勾选', { action: 'go-plans', variant: 'primary', iconName: 'plans' })
    });
  } else if (info.error) {
    content = renderEmpty({
      iconName: 'alert',
      title: info.error.code === 'CONTEXT_TOO_LARGE' ? '计划内容超过上下文预算' : '暂时读不了计划',
      body: esc(info.error.message),
      action: btn('去精简计划', { action: 'go-plans', variant: 'ghost' })
    });
  } else {
    const stats = info.stats;
    content = '<div class="tag-row" style="margin-top:2px">' +
      chip(aiTodo.length + ' 项纳入 AI') +
      (stats.completedTodayCount ? chip('含 ' + stats.completedTodayCount + ' 项今日完成') : '') +
      (stats.omittedUnscheduled ? chip('另有 ' + stats.omittedUnscheduled + ' 项无规划未纳入', 'warn') : '') +
      chip(stats.memoCount + ' 条备忘') +
      chip('上下文 ' + stats.chars + ' 字') +
      (stats.omittedMemos ? chip('省略 ' + stats.omittedMemos + ' 条备忘', 'warn') : '') +      '</div>' + privacyLine() +
      renderError(ui) +
      (ui.ai.busy ? renderLoading() : '') +
      (!current && !ui.ai.busy ? '<div class="generate-box"><div class="generate-actions">' +
        btn('生成今日裁决', { action: 'generate-ai', variant: 'primary', size: 'lg', iconName: 'ai' }) +
        '</div><p class="generate-note">生成会把本次纳入的 ' + aiTodo.length + ' 项待办' +
        (stats.completedTodayCount ? ' 和 ' + stats.completedTodayCount + ' 项今日完成' : '') +
        ' 与你最近的备忘发送到「' + esc(state.settings.model) + '」；只在你主动点击时发送。</p></div>' : '') +
      renderReading(state, current, ui.ai.busy, scope) +
      (ui.ai.busy ? '' : renderHistory(ctx, current?.id));
  }

  return '<div class="page-enter">' + header + content + '</div>';
}

export function decisionToText(decision, state) {
  const lines = ['猫铃日序 · AI 裁决', decisionWhen(decision.createdAt), '', decision.result.verdict, decision.result.summary || '', ''];
  decision.result.order.forEach((item, i) => {
    lines.push((i + 1) + '. ' + planTitle(state, item.plan_id) + ' — ' + timeText(item) + (item.why ? '：' + item.why : ''));
  });
  if (decision.result.warnings?.length) {
    lines.push('', '风险：', ...decision.result.warnings.map(w => '- ' + w));
  }
  return lines.join('\n');
}
