import { icon } from './icons.js';
import { escape, humanDuration, dateCn, monthCn, dayNumber, weekday, stampDate } from './format.js';
import { BRAND_NAME, BRAND_MARK, BRAND_SUB } from './brand.js';

export const esc = escape;

export function attrs(obj = {}) {
  return Object.entries(obj)
    .filter(([, v]) => v !== false && v !== null && v !== undefined && v !== '')
    .map(([k, v]) => ' ' + k + '="' + esc(String(v)) + '"')
    .join('');
}

export function btn(label, { action = '', id = '', variant = '', size = '', iconName = '', type = 'button', block = false, extra = '', disabled = false } = {}) {
  const classes = ['btn', variant ? 'btn-' + variant : '', size ? 'btn-' + size : '', block ? 'btn-block' : ''].filter(Boolean).join(' ');
  return '<button type="' + type + '" class="' + classes + '"' +
    (action ? ' data-action="' + esc(action) + '"' : '') +
    (id ? ' data-id="' + esc(id) + '"' : '') +
    (disabled ? ' disabled' : '') + ' ' + extra + '>' +
    (iconName ? '<span class="btn-icon">' + icon(iconName, 16) + '</span>' : '') +
    '<span>' + esc(label) + '</span></button>';
}

export function iconBtn(iconName, label, action, id = '', extra = '') {
  return '<button type="button" class="icon-btn" aria-label="' + esc(label) + '" title="' + esc(label) + '"' +
    (action ? ' data-action="' + esc(action) + '"' : '') +
    (id ? ' data-id="' + esc(id) + '"' : '') + ' ' + extra + '>' + icon(iconName, 19) + '</button>';
}

export function chip(text, tone = '', extra = '') {
  return '<span class="chip ' + tone + '" ' + extra + '>' + text + '</span>';
}

export function topbar(ctx) {
  const configured = Boolean(ctx.state.settings.apiBaseUrl && ctx.state.settings.model);
  const label = !configured ? 'AI 未配置' : ctx.ui.aiError ? 'AI 需检查' : 'AI 就绪';
  const tone = !configured ? '' : ctx.ui.aiError ? 'error' : 'ready';
  return '<header class="topbar"><div class="topbar-inner">' +
    '<a class="brand" href="#/today" aria-label="' + BRAND_NAME + '首页"><span class="brand-seal">' + BRAND_MARK + '</span>' +
    '<span class="brand-name">' + BRAND_NAME + '</span><span class="brand-sub">' + BRAND_SUB + '</span></a>' +
    '<div class="topbar-right">' +
    (configured ? '<a class="ai-chip ' + tone + '" href="#/ai" aria-label="AI 服务状态，' + esc(label) + '"><span class="dot"></span>' + esc(label) + '</a>' : '') +
    '<a class="home-settings" href="#/settings" aria-label="设置">' + icon('settings', 19) + '</a>' +
    '<a class="btn btn-sm" href="#/more" aria-label="更多功能" title="更多功能">更多</a>' +
    '</div></div></header>';
}

const NAV = [
  ['today', '今日', 'today'],
  ['plans', '计划', 'plans'],
  ['memos', '备忘', 'memos'],
  ['ai', 'AI 建议', 'ai']
];

export function bottomNav(route) {
  const links = NAV.map(([key, label, iconName]) => {
    const active = route === key || key === 'plans' && route === 'goals';
    return '<a class="nav-item' + (active ? ' active' : '') + '" href="#/' + key + '"' +
      (active ? ' aria-current="page"' : '') + '>' +
      '<span class="nav-icon">' + icon(iconName, 20) + '</span>' +
      '<span class="nav-label">' + label + '</span></a>';
  });
  links.splice(2, 0, '<button type="button" class="nav-item nav-action" data-action="capture" aria-label="新建计划、日常、小步或备忘">' +
    '<span class="nav-action-btn">' + icon('plus', 19) + '</span>' +
    '<span class="nav-label">记录</span></button>');
  return '<nav class="bottom-nav" aria-label="主导航"><div class="bottom-nav-inner">' + links.join('') + '</div></nav>';
}

export function sideRail(ctx) {
  const configured = Boolean(ctx.state.settings.apiBaseUrl && ctx.state.settings.model);
  const aiLabel = !configured ? 'AI 未配置' : ctx.ui.aiError ? 'AI 需检查' : 'AI 就绪';
  const now = ctx.now || new Date();
  const date = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  const links = NAV.map(([key, label, iconName]) => {
    const active = ctx.ui.route === key || key === 'plans' && ctx.ui.route === 'goals';
    return '<a class="rail-link' + (active ? ' active' : '') + '" href="#/' + key + '"' +
      (active ? ' aria-current="page"' : '') + '><span class="rail-link-icon">' + icon(iconName, 19) + '</span><span>' + label + '</span></a>';
  }).join('');
  return '<aside class="side-rail" aria-label="工作台导航">' +
    '<a class="rail-brand" href="#/today" aria-label="' + BRAND_NAME + '首页"><span class="rail-seal">' + BRAND_MARK + '</span><span class="rail-word">' + BRAND_NAME + '</span></a>' +
    '<div class="rail-meta"><span>TODAY</span><b>' + stampDate(date).slice(5) + '</b></div>' +
    '<nav class="rail-nav">' + links + '</nav>' +
    '<button type="button" class="rail-capture" data-action="capture">' + icon('plus', 18) + '<span>记录</span></button>' +
    '<div class="rail-foot">' + (configured ? '<a class="rail-ai ' + (ctx.ui.aiError ? 'error' : 'ready') + '" href="#/ai"><span class="dot"></span>' + esc(aiLabel) + '</a>' : '') +
    '<a class="rail-settings" href="#/settings" aria-label="设置">' + icon('settings', 17) + ' 设置</a>' +
    '<a class="rail-settings" href="#/more" aria-label="更多功能">更多</a></div></aside>';
}

export function dateBlock(now = new Date()) {
  const date = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  return '<div class="date-block" aria-hidden="true"><span class="date-num">' + dayNumber(date) + '</span>' +
    '<span class="date-meta">' + monthCn(date) + '<br>' + weekday(date) + '</span></div>';
}

export function pageHead({ eyebrow = '', title = '', titleHtml = '', lede = '', actions = '', date = null, className = '' }) {
  return '<header class="page-head ' + className + '"><div class="head-row">' +
    (date ? dateBlock(date) : '') +
    '<div class="head-copy">' +
    (eyebrow ? '<div class="eyebrow accent">' + eyebrow + '</div>' : '') +
    '<h1>' + (titleHtml || title) + '</h1>' +
    (lede ? '<p class="lede">' + lede + '</p>' : '') +
    '</div>' +
    (actions ? '<div class="head-actions">' + actions + '</div>' : '') +
    '</div></header>';
}

export function panel({ title = '', sub = '', action = '', body = '', flush = false, className = '' }) {
  return '<section class="panel ' + className + '">' +
    (title ? '<header class="panel-head"><h2>' + title + '</h2>' +
      (sub ? '<span class="sub">' + sub + '</span>' : '') +
      (action ? '<div class="panel-action">' + action + '</div>' : '') + '</header>' : '') +
    '<div class="panel-body' + (flush ? ' flush' : '') + '">' + body + '</div></section>';
}

export function empty({ iconName = 'inbox', title = '', body = '', action = '', className = '' }) {
  return '<div class="empty ' + className + '"><span class="empty-icon">' + icon(iconName, 22) + '</span>' +
    '<div class="empty-title">' + title + '</div>' +
    (body ? '<p class="empty-body">' + body + '</p>' : '') +
    (action || '') + '</div>';
}

export function banner({ tone = '', title = '', body = '', actions = '', iconName = 'alert' }) {
  return '<div class="banner ' + tone + '" role="status"><span class="banner-icon">' + icon(iconName, 18) + '</span>' +
    '<div class="banner-main"><div class="banner-title">' + title + '</div>' +
    (body ? '<div>' + body + '</div>' : '') +
    (actions ? '<div class="banner-actions">' + actions + '</div>' : '') +
    '</div></div>';
}

export function statStrip(items) {
  return '<div class="stat-strip">' + items.map(it =>
    '<div class="stat"><div class="stat-value">' + it.value + (it.unit ? '<span class="unit">' + it.unit + '</span>' : '') + '</div>' +
    '<div class="stat-label">' + it.label + '</div></div>').join('') + '</div>';
}

export function segmented(name, options, active, action) {
  return '<div class="segmented" role="tablist" aria-label="' + name + '">' + options.map(o =>
    '<button type="button" role="tab" aria-selected="' + (o.key === active) + '" class="seg-btn' + (o.key === active ? ' active' : '') + '"' +
    ' data-action="' + action + '" data-value="' + o.key + '">' + o.label + (o.count !== undefined ? '<span class="n">' + o.count + '</span>' : '') + '</button>'
  ).join('') + '</div>';
}

export function sheet({ title = '', sub = '', body = '', footer = '', className = '' }) {
  return '<div class="sheet-layer"><div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet ' + className + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '" tabindex="-1">' +
    '<header class="sheet-head"><div><h2>' + title + '</h2>' + (sub ? '<div class="sheet-sub">' + sub + '</div>' : '') + '</div>' +
    '<button type="button" class="icon-btn sheet-close" data-action="close-sheet" aria-label="关闭">' + icon('x', 19) + '</button></header>' +
    '<div class="sheet-body">' + body + '</div>' +
    (footer ? '<footer class="sheet-foot">' + footer + '</footer>' : '') +
    '</section></div>';
}

export function field({ label, name, value = '', type = 'text', placeholder = '', required = false, hint = '', id = '', extra = '', inputMode = '' }) {
  return '<label class="field">' + (label ? '<span class="field-label">' + label + (hint ? '<span class="hint">' + hint + '</span>' : '') + '</span>' : '') +
    '<input class="input" ' + (id ? 'id="' + esc(id) + '" ' : '') + 'name="' + esc(name) + '" type="' + esc(type) + '" value="' + esc(value) + '"' +
    (placeholder ? ' placeholder="' + esc(placeholder) + '"' : '') + (required ? ' required' : '') +
    (inputMode ? ' inputmode="' + esc(inputMode) + '"' : '') + ' ' + extra + '></label>';
}

export function privacyLine() {
  return '<div class="ai-privacy"><div class="mono">PRIVACY / 本机优先</div><p>只把本次纳入 AI 规划的计划标题、时间、备注和置顶/近期备忘发送到你配置的 AI 服务；每日定量任务每天参与规划；其他未勾选「今天需要完成」的无规划计划不发送。Key 只保存在本机，不写入备份。</p></div>';
}

export function timeChip(text, tone = '') {
  return '<span class="chip ' + tone + '">' + text + '</span>';
}

export function totalDuration(plans) {
  return plans.reduce((sum, p) => sum + (p.status === 'todo' ? p.durationMin : 0), 0);
}

export function shortDate(ts) {
  const d = new Date(ts);
  return (d.getMonth() + 1) + '.' + String(d.getDate()).padStart(2, '0');
}
