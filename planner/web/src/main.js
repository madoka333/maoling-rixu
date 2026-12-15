import { setLanguage, tr } from './i18n/index.js';
import { paletteFor } from './domain/palettes.js';
import { COURSE_FILE_BYTES } from './domain/course-csv.js';
import { testTargetText } from './ui/ai-destination.js';
import { saveBackup } from './ui/save-backup.js';
import { enterRoute, parentRoute } from './ui/navigation.js';
import { renderObjectives, renderObjectiveSheet, goalTabs, amount } from './screens/objectives.js';
import { createObjectiveController } from './ui/objective-controller.js';
import { effortContext } from './domain/objectives.js';
import { commitCompletion, completionDraft, completionUnits } from './domain/plan-checkoff.js';
import { renderPlanCompletion } from './screens/plan-completion.js';
import { createDraftCache } from './ui/drafts.js';
import { renderRewards, renderRoutines, renderSteps, renderStats, points } from './screens/life.js';
import { currentReward, rewardTotal } from './domain/rewards.js';
import { id as makeLifeId } from './core/id.js';
import { createLifeController } from './ui/life-controller.js';
import { createLifeNative } from './ui/life-native.js';
import { readPlanValues, readPlanDraft, syncPlanForm, setPlanType, applyPlanShortcut } from './ui/plan-form.js';
import { readBackupFile } from './ui/backup-file.js';
import { icon } from './ui/icons.js';
import { trapDialogTab } from './ui/dialog-focus.js';
import { createRixu, addDays, localDate, STORAGE_KEY, isDoneOn, previewCoursesCsv, csvSelection, parseCourseManual, parseWeeks, parsePeriodText, courseDraftIssue, DEFAULT_COURSE_SCHEDULE } from './index.js';
import { deferClockDuringPress } from './ui/clock-interaction.js';
import { LIST_BATCH, listLimit } from './ui/list-window.js';
import { monthDay, weekday, dateCn } from './ui/format.js';
import { topbar, bottomNav, sideRail, sheet, btn, banner, esc, empty } from './ui/components.js';
import { renderToday, renderTodayTimeline } from './screens/today.js';
import { renderMore } from './screens/more.js';
import { renderLedger, renderLedgerSheet } from './screens/ledger.js';
import { parseLedgerAmount } from './domain/ledger.js';
import { validDate } from './core/date.js';
import { renderImportantDays, renderImportantDaySheet } from './screens/important-days.js';
import { createPlanReminderController, showPlanReminderDialog } from './ui/reminders.js';
import { renderPlans, renderPlanResults, renderPlanSheet, planConflictMessage } from './screens/plans.js';
import { renderMemos, renderMemoSheet, renderMemoResults } from './screens/memos.js';
import { renderCoursesSheet } from './screens/courses.js';
import { prepareCourseImage, releaseCourseImage } from './ui/course-image.js';
import { renderAi, decisionToText } from './screens/ai.js';
import { renderSettings, renderExportSheet, renderImportSheet, renderClearSheet } from './screens/settings.js';

const ROOT = document.getElementById('app');
const OVERLAY = document.getElementById('overlay-root');
const TOAST = document.getElementById('toast-root');
const ROUTES = ['today', 'plans', 'memos', 'ai', 'settings', 'more', 'ledger', 'important-days', 'rewards', 'routines', 'steps', 'wish-stats', 'goals'];
const COPY_LIMIT = 5_000_000;
const clipboardPending = new Map();
const composingSearchInputs = new WeakSet();
const renderedSearchValues = new WeakMap();
const draftCache = createDraftCache();
const submittedDrafts = new Map();
let draftTimer = 0;

let app = null;
let state = null;
let status = null;
let toastTimer = null;
let clockTimer = null;
let renderedMinute = '';
const clockPressActive = deferClockDuringPress(ROOT, tick);

function minuteKey(now = new Date()) {
  return localDate(now) + '/' + now.getHours() + ':' + now.getMinutes();
}
let courseRecogController = null;
let courseImagePrepareToken = 0;
let courseImagePrepareQueue = Promise.resolve();
let shellCache = { head: '', foot: '' };
let appliedPalette = null;
let changingAppearance = false;

const ui = {
  route: 'today',
  trail: ['today'],
  sheet: null,
  planFilter: 'all',
  planQuery: '',
  memoQuery: '',
  listLimits: {},
  timelineDate: '',
  settingsDraft: null,
  settingsTest: null,
  settingsTestSeq: 0,
  settingsError: null,
  timetableError: null,
  settingsTesting: false,
  ai: {
    includeMemos: false,
    review: null,
    busy: false,
    seq: 0,
    cancelling: false,
    controller: null,
    error: null,
    errorRaw: null,
    decisionId: null,
    rejected: null,
    preview: null
  },
  aiError: null,
  lastUndo: null,
  rawCopyOk: false,
  rawCopyFailed: false
};

function routeFromHash() {
  const value = (location.hash || '').replace(/^#\/?/, '');
  return ROUTES.includes(value) ? value : 'today';
}

function capabilityMissing() {
  const missing = [];
  if (typeof structuredClone !== 'function') missing.push('structuredClone');
  if (typeof BigInt !== 'function') missing.push('BigInt');
  if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') missing.push('crypto.getRandomValues');
  if (typeof AbortController !== 'function') missing.push('AbortController');
  if (typeof TextDecoder !== 'function') missing.push('TextDecoder');
  return missing;
}

function renderUnsupported(missing) {
  ROOT.innerHTML = '<main><div class="page-head"><div class="head-row"><div class="head-copy">' +
    '<div class="eyebrow accent">' + tr('SYSTEM / 无法启动') + '</div><h1>' + tr('这个 WebView 太旧了。') + '</h1>' +
    '<p class="lede">' + tr('猫铃日序需要现代 Android System WebView 才能安全地保存数据和处理计划。检测到缺少：') + esc(missing.join('、')) + '。</p>' +
    '</div></div></div>' +
    '<div class="empty"><div class="empty-title">' + tr('更新系统 WebView 后再打开') + '</div>' +
    '<p class="empty-body">' + tr('到应用商店更新「Android System WebView」或 Chrome；Android 7 及以上的设备通常都能更新到支持的版本。') + '</p></div></main>';
  document.documentElement.dataset.ready = 'unsupported';
}

function isDark() {
  if (!state) return false;
  const theme = state.settings.theme;
  return theme === 'dark' || (theme === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function applyTheme() {
  const dark = isDark();
  const mode = dark ? 'dark' : 'light';
  const palette = paletteFor(state.settings.palette);
  // Theme variants may share a canvas but differ in their accents and gradient.
  const colors = palette[mode];
  if (colors === appliedPalette) return;
  appliedPalette = colors;
  const canvas = colors.canvas;
  const root = document.documentElement;
  root.dataset.palette = palette.id;
  root.dataset.theme = mode;
  root.style.colorScheme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas);
  try { window.RixuNative?.setChrome?.(dark, canvas); }
  catch { /* platform chrome is best-effort */ }
}

function changeAppearance(key, value) {
  if (state.settings[key] === value) return;
  // Keep unsaved fields, scroll position and keyboard focus on the live page.
  changingAppearance = true;
  try {
    app.settings.update({ [key]: value });
  } catch (error) {
    toast(errorMessage(error));
  } finally {
    changingAppearance = false;
  }
  for (const button of ROOT.querySelectorAll('[data-action="set-theme"]')) {
    const selected = button.dataset.value === state.settings.theme;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  for (const radio of ROOT.querySelectorAll('.palette-choice input')) radio.checked = radio.value === state.settings.palette;
}

function applyLanguage(value) {
  const language = setLanguage(value);
  document.documentElement.lang = language;
  document.title = tr('猫铃日序 · 计划与备忘');
  try { window.RixuNative?.setLanguage?.(language); }
  catch { /* Older shells still support the in-app picker. */ }
}

function changeLanguage(select) {
  if (select.value === state.settings.language) return;
  const lead = document.getElementById('reminder-lead')?.value;
  const enabled = document.getElementById('reminder-enabled')?.checked;
  changingAppearance = true;
  try {
    app.settings.update({ language: select.value });
  } catch (error) {
    select.value = state.settings.language;
    toast(errorMessage(error));
    return;
  } finally {
    changingAppearance = false;
  }
  applyLanguage(state.settings.language);
  lifeNative.sync();
  render();
  // Reminder drafts live in the form, while the AI form uses settingsDraft.
  if (lead !== undefined) document.getElementById('reminder-lead').value = lead;
  if (enabled !== undefined) document.getElementById('reminder-enabled').checked = enabled;
}

function ensureSettingsDraft(force) {
  if (!ui.settingsDraft || force) {
    ui.settingsDraft = {
      apiBaseUrl: state.settings.apiBaseUrl || '',
      apiKey: '',
      model: state.settings.model || '',
      clearKey: false
    };
  }
}

function ctx() {
  return { app, state, status, ui, now: new Date() };
}

const lifeController = createLifeController({ getApp: () => app, getState: () => state, ui, render: options => render(options), toast: (...args) => toast(...args) });
const objectiveController = createObjectiveController({ getApp: () => app, getState: () => state, ui, openSheet, closeSheet, renderSheet, render, navigate, toast, schedule: scheduleObjectivePlan });
const lifeNative = createLifeNative({ getState: () => state, navigate, toast: (...args) => toast(...args) });
let achievementDialog = null;
const pendingStepRequests = new Map();
function syncLifePanel() {
  const dialog = document.getElementById('life-panel');
  if (!dialog || dialog.open) return;
  dialog.addEventListener('cancel', event => { event.preventDefault(); ui.lifePanel = null; render(); });
  dialog.addEventListener('click', event => { if (event.target === dialog && (event.clientX < dialog.getBoundingClientRect().left || event.clientX > dialog.getBoundingClientRect().right || event.clientY < dialog.getBoundingClientRect().top || event.clientY > dialog.getBoundingClientRect().bottom)) { ui.lifePanel = null; render(); } });
  dialog.showModal();
}
function maybeCelebrateWish(force = false) {
  const r = state && currentReward(state.life);
  if (!r || r.status !== 'achieved' || !state.life.enabled || achievementDialog || !force && (r.celebratedAt != null || ui.lifePanel || ui.sheet || document.querySelector('dialog[open]'))) return;
  try { if (r.celebratedAt == null) app.rewards.acknowledge(); } catch (e) { toast(errorMessage(e)); return; }
  const dialog = document.createElement('dialog'); dialog.className = 'wish-celebration'; dialog.setAttribute('aria-labelledby', 'wish-achievement-title');
  dialog.innerHTML = '<div class="wish-confetti" aria-hidden="true">' + Array.from({ length: 14 }, (_, i) => '<i style="--i:' + i + '"></i>').join('') + '</div>' +
    '<div class="wish-achievement-mark" aria-hidden="true">✦</div><p class="eyebrow">' + tr('每一小步，都算数') + '</p><h2 id="wish-achievement-title">' + tr('这份心愿，抵达了。') + '</h2><p class="wish-achievement-name">' + esc(r.title) + '</p><p>' + points(rewardTotal(state.life, r.id)) + ' / ' + points(r.targetUnits) + ' ' + tr('分') + '</p><p class="form-hint">' + tr('先好好庆祝。记录实现后，可以从 0 开始下一个心愿；普通修改目标会保留已有积分。') + '</p>' +
    '<button class="btn btn-primary" type="button" data-action="life-claim-current">' + tr('记录心愿已实现') + '</button><button class="btn" type="button" data-action="life-achievement-close">' + tr('稍后记录') + '</button>';
  achievementDialog = dialog;
  dialog.addEventListener('close', () => { dialog.remove(); achievementDialog = null; });
  document.body.append(dialog); dialog.showModal();
}
function stepFeedback(units) {
  if (state.life.haptics) { try { if (window.RixuNative?.lifeHaptic) window.RixuNative.lifeHaptic(); else navigator.vibrate?.(18); } catch { /* Optional feedback never affects saved points. */ } }
  const button = document.querySelector('[data-action="life-step-tap"]');
  if (button) { const badge = document.createElement('span'); badge.className = 'small-step-saved'; badge.textContent = '+' + points(units) + ' ' + tr('分 · 已保存'); badge.setAttribute('role', 'status'); button.parentElement.append(badge); button.classList.add('small-step-pulse'); setTimeout(() => { badge.remove(); button.classList.remove('small-step-pulse'); }, 800); }
}
function completeSmallStep(target) {
  const sid = target.dataset.id || state.life.selectedStepId;
  const requestId = pendingStepRequests.get(sid) || makeLifeId('tap'); pendingStepRequests.set(sid, requestId);
  try {
    const completionId = app.steps.complete(sid, { requestId }); pendingStepRequests.delete(sid);
    const c = state.life.completions.find(c => c.id === completionId);
    render(); stepFeedback(c.units);
  } catch (e) { toast(errorMessage(e)); }
}

function storageBanner() {
  if (!status) return '';
  if (status.persistenceBlocked) {
    return banner({
      tone: 'crit', iconName: 'alert', title: tr('本地数据无法读取，原始数据没有被覆盖'),
      body: tr('原始数据还留在本机。先复制原文保存，再从备份恢复，或用当前内存内容覆盖；覆盖后原文不可恢复。此期间新增或修改的内容也不会被保存。'),
      actions: btn(tr('复制原始数据'), { action: 'copy-raw', size: 'sm', iconName: 'copy' }) +
        btn(tr('从备份恢复'), { action: 'import-data', size: 'sm', iconName: 'upload' }) +
        btn(tr('用当前内容覆盖'), { action: 'replace-storage', size: 'sm', variant: 'danger' })
    });
  }
  if (status.error) {
    return banner({
      tone: '', iconName: 'alert', title: tr('修改只在内存中'),
      body: esc(status.error),
      actions: btn(tr('重试保存'), { action: 'retry-save', size: 'sm', iconName: 'refresh' }) +
        btn(tr('导出备份'), { action: 'export-data', size: 'sm', iconName: 'download' })
    });
  }
  return '';
}

function refreshListResults(route) {
  const results = document.getElementById(route === 'today' ? 'today-timeline' : route === 'plans' ? 'plan-results' : 'memo-results');
  if (!results) return;
  // Live search and expanding a list should not replay the route entry motion.
  ROOT.classList.add('no-enter');
  results.innerHTML = route === 'today' ? renderTodayTimeline(ctx()) : route === 'plans' ? renderPlanResults(ctx()) : renderMemoResults(ctx());
  decorateObjectivePlans();
  rememberRenderedSearch(route);
}

function rememberRenderedSearch(route) {
  const input = document.getElementById(route === 'plans' ? 'plan-search' : route === 'memos' ? 'memo-search' : '');
  if (input) renderedSearchValues.set(input, input.value);
}

function searchInputRoute(target) {
  if (!target || !ROOT.contains(target) || !target.matches) return null;
  return target.matches('[data-plan-search]') ? 'plans' : target.matches('[data-live-search]') ? 'memos' : null;
}

function updateSearchInput(target, isComposing = false) {
  const route = searchInputRoute(target);
  if (!route || ui.route !== route || routeFromHash() !== route) return;
  const query = target.value;
  ui[route === 'plans' ? 'planQuery' : 'memoQuery'] = query;
  if (isComposing) composingSearchInputs.add(target);
  if (composingSearchInputs.has(target) || renderedSearchValues.get(target) === query) return;
  if (route === 'plans') ui.listLimits = {};
  else ui.listLimits.memos = LIST_BATCH;
  refreshListResults(route);
}

function finishSearchComposition(target) {
  composingSearchInputs.delete(target);
  updateSearchInput(target);
}

function restoreFocus(snapshot) {
  if (!snapshot) return;
  const el = document.getElementById(snapshot.id);
  if (!el) return;
  try {
    el.focus({ preventScroll: true });
    if (typeof snapshot.start === 'number' && el.setSelectionRange) el.setSelectionRange(snapshot.start, snapshot.end);
  } catch (e) { /* not focusable */ }
}

function render(options = {}) {
  // 同一次任务里后续的 store 通知不再触发第二次重建；任务结束自动解除。
  pendingStoreRender = false;
  suppressStoreRender = true;
  queueMicrotask(() => { suppressStoreRender = false; });
  const keepScroll = options.keepScroll !== false;
  const active = document.activeElement;
  const lifeForms = options.preserveLifeForms && ['rewards', 'routines', 'steps', 'wish-stats'].includes(ui.route)
    ? [...ROOT.querySelectorAll('form[data-form^="life-"]')] : [];
  const snapshot = active && active !== document.body && active.id && !OVERLAY.contains(active)
    ? { id: active.id, start: active.selectionStart, end: active.selectionEnd }
    : null;
  const scrollY = window.scrollY;
  const oldProgress = new Map([...ROOT.querySelectorAll('.wish-progress[data-life-focus] progress')].map(el => [el.closest('[data-life-focus]').dataset.lifeFocus, el.value]));
  if (ui.route === 'settings') ensureSettingsDraft(false);
  const context = ctx();
  const today = localDate(context.now);
  if (ui.timelineDate !== today) {
    ui.listLimits.timeline = LIST_BATCH;
    ui.timelineDate = today;
  }
  let screen;
  if (ui.route === 'today') screen = renderToday(context);
  else if (ui.route === 'plans') screen = goalTabs('plans') + renderPlans(context);
  else if (ui.route === 'goals') screen = renderObjectives(context);
  else if (ui.route === 'memos') screen = renderMemos(context);
  else if (ui.route === 'ai') screen = renderAi(context);
  else if (ui.route === 'more') screen = renderMore(context);
  else if (ui.route === 'ledger') screen = renderLedger(context);
  else if (ui.route === 'important-days') screen = renderImportantDays(context);
  else if (ui.route === 'rewards') screen = renderRewards(context);
  else if (ui.route === 'routines') screen = renderRoutines(context);
  else if (ui.route === 'steps') screen = renderSteps(context);
  else if (ui.route === 'wish-stats') screen = renderStats(context);
  else screen = renderSettings(context);
  // 外壳（侧栏/顶栏/底栏）是带实时玻璃的 fixed 层：内容没变就不重建，只换 <main>。
  const head = sideRail(context) + topbar(context);
  const foot = bottomNav(ui.route);
  const body = storageBanner() + screen;
  const main = ROOT.querySelector(':scope > main');
  if (main && head === shellCache.head && foot === shellCache.foot) {
    main.dataset.route = ui.route;
    main.innerHTML = body;
  } else {
    ROOT.innerHTML = head + '<main data-route="' + ui.route + '">' + body + '</main>' + foot;
    shellCache = { head, foot };
  }
  // 入场动画只在切换页面时播放；勾选、保存、每分钟刷新不再让整页重新淡入。
  ROOT.classList.toggle('no-enter', !options.animate);
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) for (const el of ROOT.querySelectorAll('.wish-progress[data-life-focus] progress')) {
    const before = oldProgress.get(el.closest('[data-life-focus]').dataset.lifeFocus), after = el.value;
    if (before != null && before !== after) { el.value = before; requestAnimationFrame(() => { if (el.isConnected) el.value = after; }); }
  }
  document.documentElement.dataset.route = ui.route;
  // Background snapshots and clock updates must not discard unsaved form values,
  // added/reordered steps, or focus. Explicit user submissions still reset forms.
  for (const form of lifeForms) {
    const replacement = [...ROOT.querySelectorAll('form[data-form^="life-"]')].find(next => next.dataset.form === form.dataset.form && next.dataset.id === form.dataset.id);
    if (replacement) replacement.replaceWith(form);
  }
  if (lifeForms.some(form => form.contains(active))) active.focus({ preventScroll: true });
  renderedMinute = minuteKey(context.now);
  ui.lifeRenderedDate = today;
  rememberRenderedSearch(ui.route);
  if (snapshot) restoreFocus(snapshot);
  if (!keepScroll) window.scrollTo(0, 0);
  else window.scrollTo(0, scrollY);
  decorateObjectivePlans();
  syncLifePanel();
  queueMicrotask(() => maybeCelebrateWish());
}

/* 抽屉生命周期：唯一入口、代次、稳定外壳、焦点交接。
   原则：打开/内部更新不重建主页面 DOM；关闭仅在时间已变化时补刷新，提交刷新合并一次。 */
const sheetState = { epoch: 0, mounted: false, focusTimer: 0, focusFrame: 0, returnFocusId: '', returnFocusEl: null, scrollY: 0, pointerOpened: false };

function cancelSheetFocusWork() {
  if (sheetState.focusTimer) { clearTimeout(sheetState.focusTimer); sheetState.focusTimer = 0; }
  if (sheetState.focusFrame) { cancelAnimationFrame(sheetState.focusFrame); sheetState.focusFrame = 0; }
}

function restoreSheetOrigin() {
  const id = sheetState.returnFocusId;
  const origin = sheetState.returnFocusEl;
  sheetState.returnFocusId = '';
  sheetState.returnFocusEl = null;
  const el = origin?.isConnected ? origin : (id ? document.getElementById(id) : null);
  if (el && typeof el.focus === 'function') {
    try { el.focus({ preventScroll: true }); } catch (e) { /* 元素已不可聚焦 */ }
  }
}

function currentNewDraft() {
  if (ui.sheet?.objectiveSeed) return null;
  const form = OVERLAY.querySelector('#plan-form, #memo-form');
  if (!form || form.dataset.mode === 'edit') return null;
  if (form.id === 'plan-form') return { kind: 'plan', values: readPlanDraft(form) };
  return { kind: 'memo', values: { body: form.querySelector('[name="body"]').value, pinned: form.querySelector('[name="pinned"]').checked } };
}

function showDraftStatus(message) {
  if (!ui.sheet) return;
  ui.sheet.draftStatus = message;
  const label = OVERLAY.querySelector('[data-new-draft-status]');
  if (label) label.textContent = message;
}

function flushNewDraft() {
  if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
  const draft = currentNewDraft();
  if (!draft || !ui.sheet) return;
  const signature = JSON.stringify(draft.values);
  const cached = draftCache.get(draft.kind);
  if (signature === ui.sheet.draftLastSaved && !cached.error) {
    showDraftStatus(cached.value ? tr('草稿已保存在本机。') : tr('没有待保存的更改。'));
    return;
  }
  try {
    const saved = draftCache.put(draft.kind, draft.values);
    ui.sheet.draft = saved.value;
    ui.sheet.draftLastSaved = signature;
    showDraftStatus(saved.error || tr('草稿已保存在本机。'));
  } catch { showDraftStatus(tr('草稿暂存失败，当前输入只在本次打开期间保留。')); }
}

function scheduleNewDraft(event) {
  if (!event.target.closest?.('#plan-form, #memo-form') || !currentNewDraft()) return;
  if (event.type === 'click' && !event.target.closest('[data-repeat-mode], [data-repeat-day], [data-duration], [data-date-shortcut], button[data-plan-type], [data-ai-kind], [data-daily-duration]')) return;
  if (draftTimer) clearTimeout(draftTimer);
  showDraftStatus(tr('正在暂存草稿…'));
  draftTimer = setTimeout(flushNewDraft, 400);
}

function clearNewDraft() {
  const draft = currentNewDraft();
  if (!draft) return;
  if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
  const result = draftCache.clear(draft.kind, { allowBlocked: true });
  if (result.error) { showDraftStatus(result.error); return; }
  ui.sheet.draft = null;
  ui.sheet.pendingSubmitId = null;
  ui.sheet.pendingSubmitSnapshot = null;
  ui.sheet.error = null;
  ui.sheet.draftStatus = tr('草稿已清空。');
  renderSheet({ resetInputs: true });
  if (draft.kind === 'plan') syncSchedulePanel();
  ui.sheet.draftLastSaved = JSON.stringify(currentNewDraft().values);
  focusSheet();
}

function finishNewDraft(kind, id) {
  const saved = draftCache.get(kind);
  if (app.store.getStatus().error || app.store.getStatus().persistenceBlocked) {
    const row = state[kind === 'plan' ? 'plans' : 'memos'].find(item => item.id === id);
    submittedDrafts.set(kind, { id, revision: saved.revision, snapshot: JSON.stringify(row) });
    return false;
  }
  submittedDrafts.delete(kind);
  if (!saved.value && !saved.error) return false;
  const result = draftCache.clear(kind);
  if (result.error) toast(tr('记录已保存，但旧草稿未能清空；请在新建窗口清空草稿。'));
  return !!result.error;
}

/** 关闭抽屉。默认只拆浮层，不刷新主页面；业务提交后由调用方显式 refreshMain()。 */
function closeSheet({ preserveDraft = true } = {}) {
  if (preserveDraft) flushNewDraft();
  else if (draftTimer) { clearTimeout(draftTimer); draftTimer = 0; }
  cancelSheetFocusWork();
  sheetState.epoch += 1;
  if (ui.sheet && ui.sheet.type === 'apply') ui.ai.preview = null;
  if (ui.sheet?.type === 'ledger') stopLedgerWork();
  if (ui.sheet && ui.sheet.type === 'courses') cleanupCourseSheet();
  ui.sheet = null;
  OVERLAY.innerHTML = '';
  document.body.classList.remove('sheet-open');
  document.documentElement.dataset.sheet = '';
  sheetState.mounted = false;
  restoreSheetOrigin();
  queueMicrotask(tick);
}

/** 打开或替换抽屉。同一 epoch 内的异步回调失效，旧外壳动画不重播。 */
function openSheet(next) {
  if (!next) { closeSheet(); return; }
  if (ui.sheet?.type === 'ledger') stopLedgerWork();
  flushNewDraft();
  const replacing = sheetState.mounted && ui.sheet;
  if (!replacing) {
    const active = document.activeElement;
    sheetState.returnFocusEl = active && active !== document.body && !OVERLAY.contains(active) ? active : null;
    sheetState.returnFocusId = active && active.id && !OVERLAY.contains(active)
      ? active.id
      : (document.querySelector('[data-action="open-courses"]') || {}).id || '';
    sheetState.scrollY = window.scrollY;
  }
  cancelSheetFocusWork();
  sheetState.epoch += 1;
  const kind = next.type === 'plan' && next.mode !== 'edit' && !next.objectiveSeed ? 'plan' : next.type === 'memo' && !next.memo ? 'memo' : null;
  if (kind) {
    const saved = draftCache.get(kind);
    next.draft = saved.value; next.draftStatus = saved.error || '';
    const pending = submittedDrafts.get(kind);
    const row = pending && state[kind === 'plan' ? 'plans' : 'memos'].find(item => item.id === pending.id);
    if (pending && (kind === 'plan' || pending.revision === saved.revision) && JSON.stringify(row) === pending.snapshot) {
      next.pendingSubmitId = pending.id; next.pendingSubmitSnapshot = pending.snapshot;
    }
  }
  ui.sheet = next;
  document.documentElement.dataset.sheet = next.type;
  renderSheet({ focus: !replacing, resetInputs: true });
  if (kind) {
    if (kind === 'plan') syncSchedulePanel({ fillMissing: !next.draft });
    ui.sheet.draftLastSaved = JSON.stringify(currentNewDraft().values);
  }
}

function focusSheet() {
  // 触摸打开时不自动抢占输入框：否则软键盘会在抽屉动画期间弹出并触发布局变化，
  // 这是移动端二级界面卡顿的主要来源之一。键盘打开（Enter/空格）则直接进入输入框。
  const target = sheetState.pointerOpened
    ? (OVERLAY.querySelector('[role="dialog"]') || OVERLAY.querySelector('.sheet'))
    : (OVERLAY.querySelector('[autofocus]') || OVERLAY.querySelector('[role="dialog"]') || OVERLAY.querySelector('.sheet'));
  if (target && typeof target.focus === 'function') {
    try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
  }
}

/** 焦点交接：等外壳动画首帧后再聚焦，避免与入场动画争夺；触摸打开时聚焦容器而非输入框。 */
function scheduleSheetFocus(epoch) {
  cancelSheetFocusWork();
  sheetState.focusFrame = requestAnimationFrame(() => {
    sheetState.focusFrame = 0;
    if (epoch !== sheetState.epoch) return;
    sheetState.focusTimer = setTimeout(() => {
      sheetState.focusTimer = 0;
      if (epoch !== sheetState.epoch) return;
      focusSheet();
    }, 0);
  });
}

/** 业务提交成功后的一次显式主页面刷新。 */
function refreshMain() {
  render();
}

function applySheetBody() {
  const s = ui.sheet;
  const preview = s.preview;
  const changes = preview.changes || [];
  const conflicts = preview.conflicts || [];
  const error = s.error ? '<div class="form-error show">' + esc(s.error) + '</div>' : '<div class="form-error"></div>';
  const rows = changes.map(c => {
    const before = c.before.date && c.before.start
      ? c.before.date.slice(5).replace('-', '.') + ' ' + c.before.start : tr('无规划');
    const after = c.after.date && c.after.start
      ? c.after.date.slice(5).replace('-', '.') + ' ' + c.after.start : tr('无规划');
    return '<div class="confirm-item"><span class="title">' + esc(c.title) + '</span>' +
      '<span class="times">' + esc(before) + ' → <b>' + esc(after) + '</b> · ' + tr('{0} 分钟', esc(c.after.durationMin)) + '</span></div>';
  }).join('');
  const createsExecutions = changes.some(change => state.plans.find(plan => plan.id === change.id)?.dailyMin != null);
  return sheet({
    title: tr('调整这些计划的时间？'), sub: 'CHANGES / ' + changes.length + ' ' + tr('项'),
    body: '<p class="confirm-copy">' + (createsExecutions ? tr('每日定量任务会保留，并生成当天执行项；其他计划只调整时间。') : tr('只修改日期、开始时间和时长。')) + tr('不会改变优先级或完成状态。调整后可以撤回一次。') + '</p>' +
      error + '<div class="confirm-list">' + rows + '</div>' +
      (conflicts.length ? '<div class="conflict-hint show" style="margin-top:12px">' + tr('有') + ' ' + conflicts.length + ' ' + tr('处计划或课程时间冲突。确认后仍可应用，但建议先调整。') + '</div>' +
        '<label class="toggle-row" style="margin-top:8px"><input type="checkbox" id="allow-conflicts"><span>' + tr('我知道有冲突，仍然应用') + '</span></label>' : '') +
      (preview.rejected && preview.rejected.length ? '<details class="rejected-list"><summary>' + tr('另有') + ' ' + preview.rejected.length + ' ' + tr('条建议无法应用') + '</summary><ul>' + preview.rejected.map(r => '<li>' + esc(r.planId || 'unknown') + ' — ' + esc(r.reason) + '</li>').join('') + '</ul></details>' : ''),
    footer: btn(tr('取消'), { action: 'close-sheet', variant: 'ghost' }) +
      '<button type="button" class="btn btn-primary" data-action="confirm-apply">' + tr('调整') + ' ' + changes.length + ' ' + tr('项') + '</button>'
  });
}

/** 就地更新抽屉内容：保留 .sheet-layer / .sheet-backdrop / .sheet 外壳身份，
    只替换头部文案、body 与 footer；输入值、选区和 body 滚动在替换前后搬运。
    返回是否重新挂载了外壳（首次打开或换了抽屉类型）。 */
function patchSheetDom(html, options = {}) {
  const layer = OVERLAY.querySelector('.sheet-layer');
  if (!layer) {
    OVERLAY.innerHTML = html;
    return true;
  }
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  const nextLayer = template.content.firstElementChild;
  if (!nextLayer) {
    OVERLAY.innerHTML = html;
    return true;
  }
  const curSheet = layer.querySelector('.sheet');
  const nextSheet = nextLayer.querySelector('.sheet');
  if (!curSheet || !nextSheet) { OVERLAY.innerHTML = html; return true; }
  if (curSheet.className !== nextSheet.className) { OVERLAY.innerHTML = html; return true; }
  if (curSheet.getAttribute('aria-label') !== nextSheet.getAttribute('aria-label')) options = { ...options, resetInputs: true };

  const body = curSheet.querySelector('.sheet-body');
  const scrollTop = body ? body.scrollTop : 0;
  // 保存输入状态（按 name/id 定位）。重置场景（提交成功后回到空草稿）不保留旧值。
  const saved = new Map();
  if (body && !options.resetInputs) {
    body.querySelectorAll('input, textarea, select').forEach(el => {
      const key = el.id || el.name;
      if (!key) return;
      if (el.type === 'file') return;   // file 控件的 value 不可编程赋值，跳过
      saved.set(key, {
        value: el.value,
        checked: el.checked,
        start: typeof el.selectionStart === 'number' ? el.selectionStart : null,
        end: typeof el.selectionEnd === 'number' ? el.selectionEnd : null
      });
    });
  }
  const activeKey = options.resetInputs ? '' : (() => {
    const a = document.activeElement;
    if (!a || !body || !body.contains(a)) return '';
    return a.id || a.name || '';
  })();

  // 复用节点不等于语义也能复用：读屏依赖 aria-label 判断当前页面身份。
  for (const attribute of ['aria-label', 'aria-labelledby', 'data-sheet-kind']) {
    const value = nextSheet.getAttribute(attribute);
    if (value === null) curSheet.removeAttribute(attribute);
    else curSheet.setAttribute(attribute, value);
  }
  const curHead = curSheet.querySelector('.sheet-head');
  const nextHead = nextSheet.querySelector('.sheet-head');
  if (curHead && nextHead) curHead.innerHTML = nextHead.innerHTML;
  const nextBody = nextSheet.querySelector('.sheet-body');
  if (body && nextBody) body.replaceWith(nextBody);
  const curFoot = curSheet.querySelector('.sheet-foot');
  const nextFoot = nextSheet.querySelector('.sheet-foot');
  if (curFoot && nextFoot) curFoot.replaceWith(nextFoot);
  else if (curFoot && !nextFoot) curFoot.remove();
  else if (!curFoot && nextFoot) curSheet.appendChild(nextFoot);

  // 恢复输入状态
  const newBody = curSheet.querySelector('.sheet-body');
  if (newBody) {
    saved.forEach((v, key) => {
      const el = newBody.querySelector('#' + CSS.escape(key)) || newBody.querySelector('[name="' + key + '"]');
      if (!el) return;
      try {
        if (el.type === 'checkbox' || el.type === 'radio') el.checked = v.checked;
        else if (v.value !== undefined && el.value !== v.value) el.value = v.value;
      } catch (err) { /* 不可编程赋值的控件（如 file）忽略 */ }
      if (v.start != null && typeof el.setSelectionRange === 'function') {
        try { el.setSelectionRange(v.start, v.end); } catch (e) { /* 非文本控件 */ }
      }
    });
    newBody.scrollTop = scrollTop;
  }
  if (activeKey) {
    const el = newBody && (newBody.querySelector('#' + CSS.escape(activeKey)) || newBody.querySelector('[name="' + activeKey + '"]'));
    if (el && typeof el.focus === 'function') {
      try { el.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
    }
  }
  return false;
}

/** 渲染抽屉内容。默认只更新内部状态，不抢焦点、不重播外壳进场。 */
function renderSheet(options = {}) {
  if (!ui.sheet) { closeSheet(); return; }
  const epoch = sheetState.epoch;
  let html = '';
  if (ui.sheet.type.startsWith('objective-')) html = renderObjectiveSheet(ctx());
  else if (ui.sheet.type === 'plan-complete') html = renderPlanCompletion(ctx());
  else if (ui.sheet.type === 'plan') html = renderPlanSheet(ctx());
  else if (ui.sheet.type === 'memo') html = renderMemoSheet(ctx());
  else if (ui.sheet.type === 'ledger') html = renderLedgerSheet(ctx());
  else if (ui.sheet.type === 'important-day') html = renderImportantDaySheet(ctx());
  else if (ui.sheet.type === 'important-day-delete') html = sheet({ title: tr('删除这个重要日？'), body: '<p>' + esc(ui.sheet.importantDay.title) + '</p><div data-form-error class="form-error"></div>', footer: btn(tr('取消'), { action: 'close-sheet' }) + btn(tr('确认删除'), { action: 'confirm-delete-important-day', id: ui.sheet.importantDay.id, variant: 'danger' }) });
  else if (ui.sheet.type === 'ledger-delete') html = sheet({ title: ui.sheet.account ? tr('删除这条账户？') : tr('删除这条账目？'), body: '<p>' + tr('删除后无法撤回，请先确认。') + '</p><div data-form-error class="form-error"></div>', footer: btn(tr('取消'), { action: 'close-sheet' }) + btn(tr('确认删除'), { action: 'ledger-confirm-delete', variant: 'danger' }) });
  else if (ui.sheet.type === 'courses') html = renderCoursesSheet(ctx());
  else if (ui.sheet.type === 'capture') {
    html = sheet({
      title: tr('新建'), sub: tr('CREATE / 选一种记录方式'),
      body: '<div class="sheet-choice capture-choices">' + [
        ['new-plan', tr('安排任务'), tr('设置时间、时长，或交给 AI。'), 'plans'],
        ['capture-routine', tr('记录日常'), tr('每天、每几天或每周完成一次。'), 'check'],
        ['capture-step', tr('设置小步'), tr('创建可反复完成的极小目标。'), 'spark'],
        ['new-memo', tr('写下备忘'), tr('先记下来，慢慢想。'), 'memos']
      ].map(([action, title, description, iconName]) => '<button type="button" class="choice-card" data-action="' + action + '"><span class="icon">' + icon(iconName, 22) + '</span><b>' + title + '</b><span>' + description + '</span></button>').join('') + '</div>',
      footer: btn(tr('取消'), { action: 'close-sheet', variant: 'ghost' })
    });
  } else if (ui.sheet.type === 'confirm-delete-plan') {
    html = sheet({
      title: tr('删除这项计划？'), sub: tr('DELETE / 可撤回'),
      body: '<p class="confirm-copy">' + esc(tr('「{0}」会从计划里移除。删除后可以在提示里撤回一次。', ui.sheet.plan.title)) + '</p>' + (ui.sheet.plan.dailyMin != null ? '<p class="confirm-copy">' + tr('已有执行项会保留为独立计划；撤回删除也不会重新关联。') + '</p>' : ''),
      footer: btn(tr('取消'), { action: 'close-sheet', variant: 'ghost' }) +
        '<button type="button" class="btn btn-danger" data-action="confirm-delete-plan" data-id="' + esc(ui.sheet.plan.id) + '">' + tr('删除计划') + '</button>'
    });
  } else if (ui.sheet.type === 'confirm-delete-memo') {
    html = sheet({
      title: tr('删除这条备忘？'), sub: tr('DELETE / 可撤回'),
      body: '<p class="confirm-copy">' + tr('这条备忘会从猫铃日序移除。删除后可以在提示里撤回一次。') + '</p>',
      footer: btn(tr('取消'), { action: 'close-sheet', variant: 'ghost' }) +
        '<button type="button" class="btn btn-danger" data-action="confirm-delete-memo" data-id="' + esc(ui.sheet.memo.id) + '">' + tr('删除备忘') + '</button>'
    });
  } else if (ui.sheet.type === 'apply') html = applySheetBody();
  else if (ui.sheet.type === 'export') html = renderExportSheet(ctx());
  else if (ui.sheet.type === 'import') html = renderImportSheet(ctx());
  else if (ui.sheet.type === 'clear') html = renderClearSheet(ctx());
  else if (ui.sheet.type === 'replace-storage') {
    html = sheet({
      title: tr('用当前内容覆盖？'), sub: tr('RECOVERY / 不可恢复'),
      body: (ui.sheet.error ? '<div class="form-error show">' + esc(ui.sheet.error) + '</div>' : '') + '<p class="confirm-copy">' + tr('原始本地数据已经无法读取。继续会写入当前内存中的状态，并覆盖原来的数据；覆盖后旧数据不可恢复。') + '</p>' + (!ui.rawCopyOk ? '<div class="conflict-hint show">' + tr('你还没有成功复制原始数据。覆盖会让原数据永久丢失。') + '</div>' : '') + '<div class="copy-row">' + btn(ui.rawCopyOk ? tr('再复制一次原始数据') : tr('复制原始数据'), { action: 'copy-raw', variant: 'ghost', iconName: 'copy' }) + '</div>' + '<label class="toggle-row"><input type="checkbox" id="confirm-replace"><span>' + tr('我已备份，或接受原始数据丢失') + '</span></label>',
      footer: btn(tr('取消'), { action: 'close-sheet', variant: 'ghost' }) +
        '<button type="button" class="btn btn-danger" data-action="confirm-replace">' + tr('覆盖并继续') + '</button>'
    });
  }
  if (epoch !== sheetState.epoch) return;          // 已被替换/关闭，丢弃本次渲染
  const remounted = patchSheetDom(html, options);
  document.body.classList.add('sheet-open');
  if (options.focus) {
    sheetState.mounted = true;
    scheduleSheetFocus(epoch);
  }
}

function toast(message, undo, { persistent = false, undoLabel = tr('撤回') } = {}) {
  if (!message) return;
  if (toastTimer) clearTimeout(toastTimer);
  TOAST.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = message;
  el.appendChild(text);
  if (undo) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-undo';
    button.textContent = undoLabel;
    button.addEventListener('click', async () => {
      TOAST.innerHTML = '';
      try { await undo(); } catch (e) { toast(errorMessage(e)); }
    });
    el.appendChild(button);
  }
  if (persistent) {
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'toast-dismiss';
    dismiss.textContent = tr('关闭');
    dismiss.setAttribute('aria-label', tr('关闭提示'));
    dismiss.addEventListener('click', () => { TOAST.innerHTML = ''; });
    el.appendChild(dismiss);
  }
  TOAST.appendChild(el);
  toastTimer = persistent ? null : setTimeout(() => { TOAST.innerHTML = ''; }, 6000);
}

function contentUndoAction(undo, successMessage) {
  const action = () => {
    try { undo(); toast(successMessage); render(); }
    catch (error) {
      const retryable = error?.code === 'PERSIST_FAILED';
      toast(errorMessage(error), retryable ? action : null,
        { persistent: retryable, undoLabel: tr('重试撤回') });
    }
  };
  return action;
}

function errorMessage(e) {
  return (e && e.message) || tr('操作失败，请重试');
}

function errorInfo(e) {
  return {
    code: (e && e.code) || 'ERROR',
    message: errorMessage(e),
    raw: (e && e.details && e.details.raw) || null
  };
}

function invalidateSettingsTest(clearDom = false) {
  ui.settingsTestSeq = (ui.settingsTestSeq || 0) + 1;
  ui.settingsTesting = false;
  ui.settingsTest = null;
  if (clearDom) {
    const el = document.querySelector('[data-test-result]');
    if (el) { el.className = 'test-result'; el.textContent = ''; }
  }
}

function setFormError(message) {
  const el = OVERLAY.querySelector('[data-form-error]');
  if (!el) { toast(message); return; }
  el.textContent = message;
  el.classList.add('show');
  try { el.scrollIntoView({ block: 'nearest' }); } catch (e) { /* noop */ }
}

function planInputValues(form) {
  return readPlanValues(form);
}

function syncSchedulePanel(options = {}) {
  syncPlanForm(document.getElementById('plan-form'), options);
}

function syncDailyPanel() { syncSchedulePanel(); }
function syncRepeatPanel() { syncSchedulePanel(); }

function updatePlanConflict() {
  const form = document.getElementById('plan-form');
  const hint = document.getElementById('plan-conflict');
  if (!form || !hint) return;
  const values = planInputValues(form);
  values.id = form.dataset.id || '';
  const message = planConflictMessage(values, state, new Date());
  hint.textContent = message;
  hint.classList.toggle('show', Boolean(message));
}

/* 冲突检测要遍历计划与课程；连续输入/点选时合并成一次，避免每个 input 事件都同步计算。 */
let conflictTimer = 0;
function schedulePlanConflict() {
  if (conflictTimer) clearTimeout(conflictTimer);
  conflictTimer = setTimeout(() => { conflictTimer = 0; updatePlanConflict(); }, 120);
}

function submitPlan(form) {
  const aiChecked = Boolean(form.querySelector('#plan-ai-today')?.checked);
  if (form.dataset.planType === 'ai' && !form.querySelector('#plan-daily')?.checked && aiChecked && form.dataset.aiTarget !== localDate() && form.dataset.aiConfirmed !== 'yes') {
    form.dataset.aiConfirmed = 'yes';
    setFormError(tr('日期已变化，请确认是否加入今天；再次保存将按今天记录。'));
    return;
  }
  const values = planInputValues(form);
  try {
    if (values.dailyMin != null) {
      const hours = Number(form.querySelector('#plan-daily-hours').value || 0);
      const minutes = Number(form.querySelector('#plan-daily-minutes').value || 0);
      if (!Number.isInteger(hours) || hours < 0 || hours > 8 || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) throw Error(tr('小时应为 0–8 的整数，分钟应为 0–59 的整数'));
    }
    let draftClearFailed = false;
    if (form.dataset.mode === 'edit') app.plans.update(form.dataset.id, values, { requirePersist: true });
    else {
      flushNewDraft();
      const pendingId = ui.sheet.pendingSubmitId;
      const row = pendingId && state.plans.find(item => item.id === pendingId);
      let id;
      if (row && JSON.stringify(row) === ui.sheet.pendingSubmitSnapshot) { app.plans.update(pendingId, values); id = pendingId; }
      else id = app.plans.create(values);
      draftClearFailed = ui.sheet.objectiveSeed ? false : finishNewDraft('plan', id);
      if (app.store.getStatus().error || app.store.getStatus().persistenceBlocked) {
        const pending = submittedDrafts.get('plan');
        ui.sheet.pendingSubmitId = id;
        ui.sheet.pendingSubmitSnapshot = pending?.snapshot;
        setFormError(tr('暂未保存到本机，当前输入已保留。请检查存储空间或权限后再次保存。'));
        return;
      }
    }
    closeSheet({ preserveDraft: false });
    if (form.dataset.mode !== 'edit') {
      ui.planFilter = 'all';
      ui.planQuery = '';
      ui.listLimits = {};
    }
    if (!draftClearFailed) toast(form.dataset.mode === 'edit' ? tr('计划已更新') : tr('计划已记下'));
    render();
  } catch (e) {
    setFormError(errorMessage(e));
  }
}

function submitMemo(form) {
  const body = String(form.querySelector('[name="body"]')?.value || '').trim();
  const pinned = Boolean(form.querySelector('[name="pinned"]')?.checked);
  try {
    let draftClearFailed = false;
    if (form.dataset.mode === 'edit') app.memos.update(form.dataset.id, { body, pinned });
    else {
      flushNewDraft();
      const pendingId = ui.sheet.pendingSubmitId;
      const row = pendingId && state.memos.find(item => item.id === pendingId);
      let id;
      if (row && JSON.stringify(row) === ui.sheet.pendingSubmitSnapshot) { app.memos.update(pendingId, { body, pinned }); id = pendingId; }
      else id = app.memos.create({ body, pinned });
      draftClearFailed = finishNewDraft('memo', id);
    }
    closeSheet({ preserveDraft: false });
    if (form.dataset.mode !== 'edit') ui.memoQuery = '';
    if (!draftClearFailed) toast(form.dataset.mode === 'edit' ? tr('备忘已更新') : tr('备忘已记下'));
    render();
  } catch (e) {
    setFormError(errorMessage(e));
  }
}

async function copyText(text) {
  if (typeof text !== 'string' || text.length > COPY_LIMIT) return false;
  if (window.RixuNative && typeof window.RixuNative.copyText === 'function') {
    return new Promise(resolve => {
      const id = 'cb_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
      const timer = setTimeout(() => {
        if (clipboardPending.delete(id)) resolve(false);
      }, 3000);
      clipboardPending.set(id, ok => {
        clearTimeout(timer);
        resolve(Boolean(ok));
      });
      try { window.RixuNative.copyText(id, text); }
      catch (e) {
        clearTimeout(timer);
        clipboardPending.delete(id);
        resolve(false);
      }
    });
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) { /* fall through to execCommand */ }
  }
  let area = null;
  const focused = document.activeElement;
  const start = focused?.selectionStart, end = focused?.selectionEnd;
  try {
    area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    area.tabIndex = -1;
    (OVERLAY.querySelector('[role="dialog"]') || document.body).appendChild(area);
    area.focus({ preventScroll: true });
    area.select();
    return document.execCommand('copy');
  } catch (e) { return false; }
  finally {
    area?.remove();
    if (focused?.isConnected && typeof focused.focus === 'function') {
      try {
        focused.focus({ preventScroll: true });
        if (typeof start === 'number' && focused.setSelectionRange) focused.setSelectionRange(start, end);
      } catch { /* focus restoration is best effort */ }
    }
  }
}

function openPlanSheet(planId, objectiveSeed = null) {
  const plan = planId ? state.plans.find(p => p.id === planId) : null;
  if (planId && !plan) { toast(tr('计划已不存在')); return; }
  openSheet({ type: 'plan', mode: plan ? 'edit' : 'create', plan, objectiveSeed, error: null });
  syncSchedulePanel({ fillMissing: !ui.sheet?.draft });
  schedulePlanConflict();
}

function openMemoSheet(memoId) {
  const memo = memoId ? state.memos.find(m => m.id === memoId) : null;
  if (memoId && !memo) { toast(tr('备忘已不存在')); return; }
  openSheet({ type: 'memo', memo, error: null });
}

function openCapture() { openSheet({ type: 'capture' }); }
let pendingLifeCreation = null;
function openLifeCreation(route, panel) {
  closeSheet();
  if (route === 'routines') ui.lifeDate = '';
  if (route === ui.route) { ui.lifePanel = panel; render(); return; }
  pendingLifeCreation = { route, panel };
  navigate(route);
}

function togglePlan(planId, date = localDate()) {
  const plan = state.plans.find(p => p.id === planId);
  if (!plan) return toast(tr('计划已不存在'));
  if (ui.sheet?.type === 'plan-complete') return;
  try {
    if (isDoneOn(plan, date)) {
      const before = state.life.entries.reduce((n, e) => n + e.units, 0);
      app.plans.setDone(planId, false, date);
      const delta = state.life.entries.reduce((n, e) => n + e.units, 0) - before;
      render();
      toast(tr('已恢复为待办') + (delta ? ' · ' + points(delta) + ' ' + tr('分') : ''));
      return;
    }
    const draft = completionDraft(state, plan, date);
    if (draft.needsConfirmation) openSheet(draft);
    else finishPlan(draft);
  } catch (e) { toast(errorMessage(e)); }
}

function finishPlan(draft, units = 0, effort = null) {
  const result = commitCompletion(app, draft, units, effort);
  if (ui.sheet === draft) closeSheet();
  render();
  const selector = '[data-action="toggle-plan"][data-id="' + CSS.escape(draft.planId) + '"]' +
    ':is(:not([data-date]),[data-date="' + CSS.escape(draft.date) + '"])';
  ROOT.querySelectorAll(selector + '.done').forEach(el => el.classList.add('just-done'));
  const message = result.units ? tr('计划已完成 · +') + points(result.units) + ' ' + tr('分')
    : draft.rewardId ? tr('计划已完成 · 本次未加分') : tr('计划已完成');
  const restored = effort?.units ? tr('已恢复为待办，投入记录已保留') : tr('已恢复为待办');
  toast(message, contentUndoAction(result.undo, restored));
  if (!sheetState.pointerOpened && !draft.needsConfirmation) {
    const check = ROOT.querySelector(selector + '.done');
    (check || TOAST.querySelector('.toast-undo'))?.focus({ preventScroll: true });
  }
}

function submitPlanCompletion(form) {
  const draft = ui.sheet;
  if (draft?.type !== 'plan-complete') return;
  try {
    const input = form.elements.points;
    const units = input && !input.disabled ? completionUnits(input.value) : 0;
    const effort = form.elements.effortUnits;
    finishPlan(draft, units, effort && !effort.disabled
      ? { units: parseEffortUnits(effort.value), ...draft.effortRef } : null);
  } catch (e) {
    const error = form.querySelector('[data-completion-error]');
    if (error) { error.textContent = errorMessage(e); error.classList.add('show'); }
  }
}

function parseEffortUnits(value) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error(tr('本次投入请填写非负整数'));
  return Number(value);
}
function scheduleObjectivePlan(goalId, childId) {
  const goal = state.objectives.goals.find(g => g.id === goalId), child = goal?.children.find(c => c.id === childId);
  if (!child || goal.status !== 'active') return toast(tr('请先恢复目标再安排计划'));
  closeSheet();
  openPlanSheet(null, { title: child.title, objectiveRef: { goalId, childId } });
}
function decorateObjectivePlans() {
  ROOT.querySelectorAll('[data-objective-tools]').forEach(e => e.remove());
  for (const row of ROOT.querySelectorAll('.plan-row, .tl-row, .next-card')) {
    const toggle = row.querySelector('[data-action="toggle-plan"]'), plan = toggle && state.plans.find(p => p.id === toggle.dataset.id);
    const date = toggle?.dataset.date || (plan?.sourceGoalId || plan?.rewardDaily ? plan.date : localDate());
    const c = plan && effortContext(state, plan, date);
    if (!c) continue;
    const tools = document.createElement('div'); tools.className = 'objective-plan-tools'; tools.dataset.objectiveTools = '';
    tools.innerHTML = '<button class="btn btn-ghost btn-sm" data-action="objective-open" data-goal="' + esc(c.goal.id) + '">' + esc(c.goal.title + ' / ' + c.child.title) + '</button><small>' + tr('本次已记') + ' ' + amount(c.actual, c.goal.metric) + '</small><button class="btn btn-sm" data-action="objective-record" data-id="' + esc(plan.id) + '" data-date="' + esc(date) + '"' + (c.canRecord ? '' : ' disabled') + '>' + tr('记录投入') + '</button>';
    if (row.matches('.next-card')) row.append(tools); else row.after(tools);
  }
}

function toggleMemoPin(memoId) {
  const memo = state.memos.find(m => m.id === memoId);
  if (!memo) return toast(tr('备忘已不存在'));
  try {
    app.memos.update(memoId, { pinned: !memo.pinned });
    toast(memo.pinned ? tr('已取消置顶') : tr('已置顶'));
    render();
  } catch (e) { toast(errorMessage(e)); }
}

function timetableOn() {
  return state.settings.timetableEnabled === true;
}

function requireTimetableUi() {
  if (timetableOn()) return true;
  toast(tr('课表功能未开启，请先在设置中启用'));
  return false;
}

function setTimetableEnabled(enabled) {
  if (enabled === timetableOn()) return;
  try {
    app.settings.setTimetableEnabled(enabled);
    ui.timetableError = null;
    invalidateAiRequest();
    if (!enabled) {
      invalidateCourseImage(true);
      if (ui.sheet?.type === 'courses') closeSheet();
    }
    toast(enabled ? tr('课表已启用') : tr('课表已关闭，已有课程已保留'));
    render();
  } catch (e) {
    ui.timetableError = errorMessage(e);
    render();
  }
}

function saveSettings() {
  const form = document.getElementById('settings-form');
  if (!form) return;
  const fd = new FormData(form);
  const apiBaseUrl = String(fd.get('apiBaseUrl') || '').trim();
  const apiKey = String(fd.get('apiKey') || '');
  const model = String(fd.get('model') || '').trim();
  ensureSettingsDraft(false);
  ui.settingsDraft.apiBaseUrl = apiBaseUrl;
  ui.settingsDraft.model = model;
  ui.settingsDraft.apiKey = apiKey;
  const patch = { apiBaseUrl, model };
  if (apiKey) patch.apiKey = apiKey;
  else if (ui.settingsDraft.clearKey) patch.apiKey = '';
  try {
    app.settings.update(patch);
    const next = app.store.getState().settings;
    ui.settingsDraft = { apiBaseUrl: next.apiBaseUrl, apiKey: '', model: next.model, clearKey: false };
    ui.settingsError = null;
    invalidateSettingsTest();
    ui.ai.error = null;
    ui.ai.errorRaw = null;
    ui.ai.rejected = null;
    ui.ai.preview = null;
    ui.aiError = null;
    toast(tr('设置已保存'));
    applyTheme();
    render();
  } catch (e) {
    ui.settingsError = errorMessage(e);
    render();
  }
}

async function testConnection() {
  if (ui.settingsTesting) return;
  const form = document.getElementById('settings-form');
  if (!form) return;
  const fd = new FormData(form);
  const apiBaseUrl = String(fd.get('apiBaseUrl') || '').trim();
  const apiKeyInput = String(fd.get('apiKey') || '');
  const model = String(fd.get('model') || '').trim();
  ensureSettingsDraft(false);
  const reuse = !ui.settingsDraft.clearKey && apiBaseUrl === state.settings.apiBaseUrl;
  const apiKey = apiKeyInput || (reuse ? state.settings.apiKey : '');
  ui.settingsDraft.apiBaseUrl = apiBaseUrl;
  ui.settingsDraft.model = model;
  if (apiKeyInput) ui.settingsDraft.apiKey = apiKeyInput;
  const seq = ++ui.settingsTestSeq;
  ui.settingsTesting = true;
  ui.settingsTest = { tone: '', text: tr('正在发送一次极短请求…') };
  render();
  try {
    const result = await app.client.testConnection({ apiBaseUrl, apiKey, model });
    if (seq !== ui.settingsTestSeq) return;
    ui.settingsTest = { tone: 'ok', text: tr('连接正常 · HTTP') + ' ' + result.status + ' · ' + result.elapsedMs + ' ms' };
    ui.ai.error = null;
    ui.ai.errorRaw = null;
    ui.aiError = null;
  } catch (e) {
    if (seq !== ui.settingsTestSeq) return;
    ui.settingsTest = { tone: 'crit', text: errorMessage(e) + ((e && e.code) ? '（' + e.code + '）' : '') };
  } finally {
    if (seq === ui.settingsTestSeq) {
      ui.settingsTesting = false;
      render();
    }
  }
}

function invalidateAiRequest() {
  ui.ai.seq = (ui.ai.seq || 0) + 1;
  if (ui.ai.busy || ui.ai.controller) { try { app.ai.cancel(); } catch (e) { /* noop */ } }
  ui.ai.busy = false;
  ui.ai.cancelling = false;
  ui.ai.controller = null;
  ui.ai.preview = null;
  ui.ai.rejected = null;
  ui.ai.error = null;
  ui.ai.errorRaw = null;
  ui.aiError = null;
}

async function generateAi() {
  if (ui.ai.busy) return;
  if (!state.settings.apiBaseUrl || !state.settings.model) { toast(tr('先配置 AI 服务')); navigate('settings'); return; }
  const review = ui.ai.review;
  if (!review) { render(); toast(tr('请核对本次发送范围')); return; }
  const includeMemos = ui.ai.includeMemos;
  ui.ai.includeMemos = false;
  ui.ai.review = null;
  const seq = (ui.ai.seq || 0) + 1;
  ui.ai.seq = seq;
  ui.ai.busy = true;
  ui.ai.cancelling = false;
  ui.ai.error = null;
  ui.ai.errorRaw = null;
  ui.ai.rejected = null;
  ui.ai.preview = null;
  ui.aiError = null;
  render();
  const controller = new AbortController();
  ui.ai.controller = controller;
  try {
    const result = await app.ai.generate({ signal: controller.signal, includeMemos, review });
    if (ui.ai.seq !== seq) return;
    ui.ai.decisionId = result.decisionId;
    ui.ai.rejected = result.rejected || [];
    toast(tr('建议已生成'));
  } catch (e) {
    if (ui.ai.seq !== seq) return;
    if (e && e.code === 'CANCELLED') toast(tr('已取消生成'));
    else {
      const info = errorInfo(e);
      ui.ai.error = info;
      ui.ai.errorRaw = info.raw;
      ui.aiError = info.message;
    }
  } finally {
    if (ui.ai.seq === seq) {
      ui.ai.busy = false;
      ui.ai.cancelling = false;
      ui.ai.controller = null;
      render();
    }
  }
}

function cancelAi() {
  if (!ui.ai.busy) return;
  invalidateAiRequest();
  toast(tr('已取消生成'));
  render();
}

function applyPreview(decisionId) {
  try {
    const preview = app.decisions.preview(decisionId);
    if (!preview.changes.length) { toast(tr('没有需要修改的时间')); return; }
    ui.ai.preview = preview;
    openSheet({ type: 'apply', decisionId, preview, error: null });
  } catch (e) {
    toast(errorMessage(e));
    render();
  }
}

function confirmApply() {
  const s = ui.sheet;
  if (!s || !s.decisionId) return;
  const allow = Boolean(document.getElementById('allow-conflicts')?.checked);
  try {
    const token = app.decisions.apply(s.decisionId, { allowConflicts: allow });
    ui.lastUndo = { token, decisionId: s.decisionId };
    ui.ai.preview = null;
    closeSheet();
    toast(tr('已按建议调整时间'), async () => {
      try {
        app.decisions.undo(token);
        ui.lastUndo = null;
        toast(tr('已撤回'));
        render();
      } catch (e) { toast(errorMessage(e)); }
    });
    render();
  } catch (e) {
    s.error = errorMessage(e);
    renderSheet();
  }
}

function undoDecision(token) {
  try {
    app.decisions.undo(token);
    ui.lastUndo = null;
    ui.ai.error = null;
    toast(tr('已撤回这次应用'));
    render();
  } catch (e) {
    toast(errorMessage(e));
    render();
  }
}

function openExport(legacy = false) {
  openSheet({ type: 'export', legacy });
}

function openImport() {
  openSheet({ type: 'import', importText: '', importPreview: null, importFileName: '', importReading: false, importReadSeq: 0, recoveryConfirmed: false, error: null });
}

async function handleBackupFile(file) {
  if (!file || ui.sheet?.type !== 'import') return;
  const target = ui.sheet, epoch = sheetState.epoch;
  const seq = ++target.importReadSeq;
  target.importText = document.getElementById('import-json')?.value || '';
  target.importPreview = null;
  target.importFileName = '';
  target.importReading = true;
  target.error = null;
  renderSheet();
  const current = () => ui.sheet === target && sheetState.epoch === epoch && target.importReadSeq === seq;
  try {
    const text = await readBackupFile(file);
    if (!current()) return;
    target.importText = text.replace(/\r\n?/g, '\n');
    target.importFileName = file.name || tr('备份文件');
    target.importPreview = app.settings.validateImport(target.importText);
    target.checkedAtRevision = app.store.getStatus().revision;
  } catch (error) {
    if (!current()) return;
    target.importPreview = null;
    target.error = errorMessage(error);
  } finally {
    if (current()) {
      target.importReading = false;
      renderSheet({ resetInputs: true });
    }
  }
}

function checkImport() {
  if (ui.sheet?.type !== 'import' || ui.sheet.importReading) return;
  const text = document.getElementById('import-json')?.value || '';
  ui.sheet.importText = text;
  try {
    ui.sheet.importPreview = app.settings.validateImport(text);
    ui.sheet.checkedAtRevision = app.store.getStatus().revision;
    ui.sheet.error = null;
  } catch (e) {
    ui.sheet.importPreview = null;
    ui.sheet.error = errorMessage(e);
  }
  renderSheet();
}

function confirmImport() {
  if (ui.sheet?.type !== 'import' || ui.sheet.importReading) return;
  const recovering = app.store.getStatus().persistenceBlocked;
  if (recovering && !document.getElementById('confirm-recover-import')?.checked) {
    ui.sheet.error = tr('请先确认已保存原始数据或接受覆盖不可读原文。');
    renderSheet();
    return;
  }
  const text = document.getElementById('import-json')?.value ?? '';
  if (!ui.sheet.importPreview || text !== ui.sheet.importText || ui.sheet.checkedAtRevision !== app.store.getStatus().revision) {
    ui.sheet.importPreview = null;
    ui.sheet.error = tr('本机或备份内容已变化，请重新检查这份 JSON。');
    renderSheet();
    return;
  }
  try {
    const undo = app.settings.import(text, { replaceUnreadable: recovering });
    lifeNative.reset();
    closeSheet();
    ui.settingsDraft = null;
    ensureSettingsDraft(true);
    ui.settingsError = null;
    invalidateSettingsTest();
    ui.ai.error = null;
    ui.ai.errorRaw = null;
    ui.ai.rejected = null;
    ui.ai.preview = null;
    ui.aiError = null;
    if (undo) toast(tr('备份已导入，AI 设置保持本机不变'), contentUndoAction(undo, tr('已恢复导入前的数据')));
    else toast(tr('已从备份恢复，不可读原文已被覆盖'));
    render();
  } catch (e) {
    ui.sheet.importText = text;
    ui.sheet.error = errorMessage(e);
    renderSheet();
  }
}

function openClear() {
  openSheet({ type: 'clear' });
}

function confirmClear() {
  try {
    const undo = app.settings.clearContents();
    closeSheet();
    toast(tr('已清空计划与备忘'), contentUndoAction(undo, tr('已恢复')));
    render();
  } catch (e) {
    ui.sheet.error = errorMessage(e);
    renderSheet();
  }
}

async function copyRaw() {
  let raw = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { /* noop */ }
  if (!raw) return toast(tr('没有可复制的原始数据'));
  let text = raw;
  let redacted = false;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.settings) {
      delete parsed.settings.apiKey;
      delete parsed.settings.apiBaseUrl;
      delete parsed.settings.model;
      text = JSON.stringify(parsed);
      redacted = true;
    }
  } catch (e) { /* unreadable: keep raw, including any accidental key */ }
  if (text.length > COPY_LIMIT) {
    ui.rawCopyFailed = true;
    ui.rawCopyOk = false;
    toast(tr('原始数据超过剪贴板上限，未复制。不要覆盖本机数据。'));
    if (ui.sheet?.type === 'replace-storage') renderSheet();
    return;
  }
  const ok = await copyText(text);
  ui.rawCopyOk = ok;
  ui.rawCopyFailed = !ok;
  if (ok) toast(redacted ? tr('原始数据已复制（已移除 Key）') : tr('原始数据已复制（无法解析，可能含 Key）'));
  else toast(tr('复制失败；请先不要覆盖本机数据'));
  if (ui.sheet?.type === 'replace-storage') renderSheet();
}

function retrySave() {
  try {
    const ok = app.store.retrySave();
    toast(ok ? tr('已重新保存到本机') : tr('仍然无法保存'));
    render();
  } catch (e) { toast(errorMessage(e)); }
}

function confirmReplaceStorage() {
  if (!document.getElementById('confirm-replace')?.checked) {
    ui.sheet.error = tr('请先勾选确认：你已经备份，或接受原始数据丢失。');
    renderSheet();
    return;
  }
  try {
    const ok = app.store.retrySave({ replaceUnreadable: true });
    closeSheet();
    toast(ok ? tr('已用当前数据覆盖并重新保存') : tr('写入仍然失败'));
    render();
  } catch (e) { toast(errorMessage(e)); }
}

async function saveExport(button) {
  if (ui.sheet?.type !== 'export' || button.disabled) return;
  const json = document.getElementById('export-json')?.value;
  if (!json) return toast(tr('请重新打开导出窗口'));
  button.disabled = true;
  try {
    const result = await saveBackup(json, { legacy: ui.sheet.legacy });
    toast(result === 'saved' ? tr('备份已保存') : result === 'cancelled' ? tr('已取消保存') : tr('已请求下载，请在浏览器中查看'));
  } catch (e) { toast(errorMessage(e)); }
  finally { button.disabled = false; }
}

async function copyExport() {
  const text = document.getElementById('export-json')?.value || '';
  if (text.length > COPY_LIMIT) {
    toast(tr('备份超过剪贴板上限，无法复制；请先减少数据再导出'));
    return;
  }
  const ok = await copyText(text);
  toast(ok ? tr('备份 JSON 已复制') : tr('复制失败，请手动选择文本'));
}

function openApplyPreview() {
  const current = state.decisions.find(d => d.id === ui.ai.decisionId) || state.decisions[0];
  if (!current) return toast(tr('没有可应用的建议'));
  applyPreview(current.id);
}

async function copyDecision(id) {
  const decision = state.decisions.find(d => d.id === id) || state.decisions[0];
  if (!decision) return toast(tr('建议已不存在'));
  const ok = await copyText(decisionToText(decision, state));
  toast(ok ? tr('建议已复制') : tr('复制失败，请手动选择文本'));
}

function saveCourseSchedule() {
  if (!requireTimetableUi()) return;
  if (ui.sheet?.type !== 'courses') return;
  try {
    const mode = document.getElementById('schedule-mode')?.value || 'auto';
    const winter = [], summer = [];
    for (let n = 1; n <= 11; n++) {
      const wStart = document.getElementById(`schedule-winter-${n}-start`)?.value || '';
      const wEnd = document.getElementById(`schedule-winter-${n}-end`)?.value || '';
      const sStart = document.getElementById(`schedule-summer-${n}-start`)?.value || '';
      const sEnd = document.getElementById(`schedule-summer-${n}-end`)?.value || '';
      if (wStart && wEnd) winter.push({ period: n, start: wStart, end: wEnd });
      if (sStart && sEnd) summer.push({ period: n, start: sStart, end: sEnd });
    }
    app.courses.setSchedule({ mode, summerStart: '05-01', winterStart: '10-01', winter, summer });
    invalidateCourseImage(false);
    ui.sheet.courseError = null;
    toast(tr('作息已保存'));
    render();
    renderSheet();
  } catch (e) {
    ui.sheet.courseError = errorMessage(e);
    renderSheet();
  }
}

function cleanupCourseSheet() {
  courseImagePrepareToken++;
  if (courseRecogController) { try { courseRecogController.abort(); } catch (e) { /* noop */ } courseRecogController = null; }
  for (const image of ui.sheet?.courseImages || []) releaseCourseImage(image);
  if (ui.sheet) {
    ui.sheet.courseSeq = (ui.sheet.courseSeq || 0) + 1;
    ui.sheet.courseFileSeq = (ui.sheet.courseFileSeq || 0) + 1;
    ui.sheet.courseImages = [];
    ui.sheet.courseBusy = false;
    ui.sheet.courseDrafts = null;
    ui.sheet.courseScheduleCandidate = null;
    ui.sheet.courseScheduleDraft = null;
  }
}

function invalidateCourseImage(clearImage = true) {
  if (!ui.sheet || ui.sheet.type !== 'courses') return;
  courseImagePrepareToken++;
  if (courseRecogController) { try { courseRecogController.abort(); } catch (e) { /* noop */ } courseRecogController = null; }
  ui.sheet.courseSeq = (ui.sheet.courseSeq || 0) + 1;
  ui.sheet.courseFileSeq = (ui.sheet.courseFileSeq || 0) + 1;
  ui.sheet.coursePreview = null;
  ui.sheet.courseFileName = '';
  ui.sheet.courseBusy = false;
  ui.sheet.courseDrafts = null;
  ui.sheet.courseWarnings = [];
  ui.sheet.courseScheduleCandidate = null;
  ui.sheet.courseScheduleDraft = null;
  ui.sheet.courseUnresolved = [];
  if (clearImage) {
    for (const image of ui.sheet.courseImages || []) releaseCourseImage(image);
    ui.sheet.courseImages = [];
  }
}

async function handleCourseImageFiles(fileList) {
  if (!requireTimetableUi()) return;
  if (!fileList || !fileList.length || ui.sheet?.type !== 'courses' || ui.sheet.courseView !== 'image') return;
  const sheet = ui.sheet;
  const files = [...fileList];
  if (files.length > 6) { sheet.courseError = tr('一次最多 6 张图片'); renderSheet(); return; }
  const existing = sheet.courseImages || [];
  if (existing.length + files.length > 6) { sheet.courseError = tr('一次最多 6 张图片'); renderSheet(); return; }
  const sourceBytes = existing.reduce((sum, image) => sum + (image.sourceBytes || 0), 0);
  if (sourceBytes + files.reduce((sum, file) => sum + file.size, 0) > 24 * 1024 * 1024) {
    sheet.courseError = tr('图片源文件合计超过 24 MB，请减少张数或裁剪');
    renderSheet();
    return;
  }
  const seq = (sheet.courseSeq || 0) + 1;
  const token = ++courseImagePrepareToken;
  sheet.courseSeq = seq;
  sheet.courseBusy = false;
  if (courseRecogController) { try { courseRecogController.abort(); } catch (e) { /* noop */ } courseRecogController = null; }
  sheet.courseDrafts = null;
  sheet.courseWarnings = [];
  sheet.courseScheduleCandidate = null;
  sheet.courseScheduleDraft = null;
  sheet.courseUnresolved = [];
  sheet.courseError = null;
  renderSheet();
  const job = courseImagePrepareQueue.catch(() => {}).then(async () => {
    const added = [];
    let compressed = existing.reduce((sum, image) => sum + (image.bytes || 0), 0);
    try {
      for (const file of files) {
        const image = await prepareCourseImage(file, {
          isCurrent: () => token === courseImagePrepareToken && ui.sheet === sheet && sheet.courseSeq === seq
        });
        added.push({ ...image, id: 'cimg_' + Date.now().toString(36) + '_' + added.length, role: 'auto', sourceBytes: file.size });
        compressed += image.bytes || 0;
        if (compressed > 1280 * 1024) throw new Error(tr('压缩图片合计超过 1.25 MB，请减少张数或裁剪'));
      }
    } catch (e) {
      // 半途失败或取消：已生成的预览 URL 不会进入抽屉，在这里释放。
      for (const image of added) releaseCourseImage(image);
      throw e;
    }
    return added;
  });
  courseImagePrepareQueue = job.catch(() => {});
  try {
    const added = await job;
    if (ui.sheet !== sheet || sheet.courseSeq !== seq || token !== courseImagePrepareToken) {
      for (const image of added) releaseCourseImage(image);
      return;
    }
    sheet.courseImages = [...existing, ...added];
  } catch (e) {
    if (e?.code === 'CANCELLED') return;
    if (ui.sheet === sheet && sheet.courseSeq === seq && token === courseImagePrepareToken) sheet.courseError = errorMessage(e);
  }
  if (ui.sheet === sheet && sheet.courseSeq === seq && token === courseImagePrepareToken) renderSheet();
}

function moveCourseImage(index, direction) {
  if (ui.sheet?.type !== 'courses' || !ui.sheet.courseImages) return;
  const to = index + direction;
  if (to < 0 || to >= ui.sheet.courseImages.length) return;
  invalidateCourseImage(false);
  const list = ui.sheet.courseImages;
  [list[index], list[to]] = [list[to], list[index]];
  ui.sheet.courseDrafts = null;
  ui.sheet.courseWarnings = [];
  ui.sheet.courseScheduleCandidate = null;
  ui.sheet.courseUnresolved = [];
  renderSheet();
}

function removeCourseImage(index) {
  if (ui.sheet?.type !== 'courses' || !ui.sheet.courseImages) return;
  invalidateCourseImage(false);
  const [removed] = ui.sheet.courseImages.splice(index, 1);
  if (removed) releaseCourseImage(removed);
  ui.sheet.courseDrafts = null;
  ui.sheet.courseWarnings = [];
  ui.sheet.courseScheduleCandidate = null;
  ui.sheet.courseUnresolved = [];
  refreshCourseSheetControls();
  renderSheet();
}

function updateCourseImageRole(target) {
  if (ui.sheet?.type !== 'courses') return;
  const image = ui.sheet.courseImages?.[Number(target.dataset.courseImageIndex)];
  if (!image) return;
  image.role = target.value;
  invalidateCourseImage(false);
  ui.sheet.courseDrafts = null;
  renderSheet();
}


function refreshCourseSheetControls() {
  const sheet = ui.sheet;
  if (!sheet || sheet.type !== 'courses') return;
  const dirty = Boolean(sheet.courseTermDirty);
  const busy = Boolean(sheet.courseBusy);
  const term = state.term;
  const configured = Boolean(state.settings.apiBaseUrl && state.settings.model);
  const drafts = sheet.courseDrafts || [];
  const issues = drafts.map(d => courseDraftIssue(d, { totalWeeks: term?.totalWeeks || 0, schedule: courseEffectiveSchedule() }));
  const setAction = (action, disabled) => {
    document.querySelectorAll('[data-action="' + action + '"]').forEach(el => { el.disabled = disabled; });
  };
  setAction('confirm-course-image', busy || dirty || !drafts.length || issues.some(Boolean));
  setAction('confirm-course-import', dirty || !term || !sheet.coursePreview || !csvSelection(sheet.coursePreview, sheet.courseReplace).allowed);
  setAction('add-course', dirty || !term);
  document.querySelectorAll('#course-file, #course-image').forEach(el => { el.disabled = dirty || !term; });
  const startButton = document.querySelector('[data-action="start-course-recognition"]');
  if (startButton) {
    startButton.disabled = !(sheet.courseImages || []).length || !term || !configured || busy || dirty;
    const label = startButton.querySelector('span');
    if (label) label.textContent = dirty ? tr('先保存学期') : busy ? tr('识别中…') : tr('开始识别');
  }
  const cancel = document.querySelector('[data-action="cancel-course-recognition"]');
  if (cancel) cancel.hidden = !busy;
  const note = document.querySelector('[data-term-dirty]');
  if (note) note.hidden = !dirty;
  if (!dirty && sheet.courseError === tr('学期有未保存修改，先更新学期再识别或导入')) sheet.courseError = null;
}

function updateCourseTermDraft() {
  if (ui.sheet?.type !== 'courses') return;
  const sheet = ui.sheet;
  const startDate = document.getElementById('course-term-start')?.value || '';
  const totalWeeks = Number(document.getElementById('course-term-weeks')?.value);
  const next = { startDate, totalWeeks };
  if (sheet.courseTermDraft && sheet.courseTermDraft.startDate === startDate
    && sheet.courseTermDraft.totalWeeks === totalWeeks) return;
  sheet.courseTermDraft = next;
  const saved = state.term;
  const dirty = !saved || saved.startDate !== startDate || saved.totalWeeks !== totalWeeks;
  sheet.courseTermDirty = dirty;
  if (dirty) {
    if (courseRecogController) { try { courseRecogController.abort(); } catch (e) { /* noop */ } courseRecogController = null; }
    sheet.courseSeq = (sheet.courseSeq || 0) + 1;
    sheet.courseFileSeq = (sheet.courseFileSeq || 0) + 1;
    sheet.courseBusy = false;
    sheet.courseDrafts = null;
    sheet.coursePreview = null;
    sheet.courseWarnings = [];
    sheet.courseError = tr('学期有未保存修改，先更新学期再识别或导入');
    document.querySelectorAll('.course-image-list, .import-preview').forEach(el => el.remove());
  }
  refreshCourseSheetControls();
}

async function startCourseRecognition() {
  if (!requireTimetableUi()) return;
  if (ui.sheet?.type !== 'courses' || ui.sheet.courseView !== 'image') return;
  const sheet = ui.sheet;
  if (sheet.courseTermDirty) { sheet.courseError = tr('学期有未保存修改，先更新学期'); renderSheet(); return; }
  if (!(sheet.courseImages || []).length || !state.term) { sheet.courseError = tr('先选图片并保存学期'); renderSheet(); return; }
  if (!state.settings.apiBaseUrl || !state.settings.model) { sheet.courseError = tr('请先在设置里配置支持图片的 AI 服务'); renderSheet(); return; }
  if (courseRecogController) { try { courseRecogController.abort(); } catch (e) { /* noop */ } }
  const seq = (sheet.courseSeq || 0) + 1;
  sheet.courseSeq = seq;
  const controller = new AbortController();
  courseRecogController = controller;
  const expected = app.courses.importVersion();
  sheet.courseBusy = true;
  sheet.courseError = null;
  sheet.courseDrafts = null;
  sheet.courseWarnings = [];
  sheet.courseScheduleCandidate = null;
  sheet.courseScheduleDraft = null;
  sheet.courseUnresolved = [];
  renderSheet();
  try {
    const result = await app.recognizeTimetable({ images: sheet.courseImages.map(image => ({ dataUrl: image.dataUrl, role: image.role })), term: state.term, schedule: state.courseSchedule }, { signal: controller.signal });
    if (ui.sheet !== sheet || sheet.courseSeq !== seq || sheet.courseView !== 'image') return;
    sheet.courseDrafts = result.courses;
    sheet.courseWarnings = result.warnings || [];
    sheet.courseScheduleCandidate = result.scheduleCandidate || null;
    sheet.courseUnresolved = result.unresolvedItems || [];
    sheet.courseBase = expected;
  } catch (e) {
    if (ui.sheet === sheet && sheet.courseSeq === seq) sheet.courseError = errorMessage(e);
  } finally {
    if (ui.sheet === sheet && sheet.courseSeq === seq) {
      sheet.courseBusy = false;
      if (courseRecogController === controller) courseRecogController = null;
      renderSheet();
    }
  }
}

function cancelCourseRecognition() {
  if (ui.sheet?.type !== 'courses') return;
  if (courseRecogController) { try { courseRecogController.abort(); } catch (e) { /* noop */ } courseRecogController = null; }
  ui.sheet.courseSeq = (ui.sheet.courseSeq || 0) + 1;
  ui.sheet.courseBusy = false;
  ui.sheet.courseError = tr('已取消识别');
  renderSheet();
}

function updateCourseDraft(target) {
  if (!ui.sheet || ui.sheet.type !== 'courses') return;
  const index = Number(target.dataset.courseIndex);
  const draft = ui.sheet.courseDrafts?.[index];
  if (!draft) return;
  const field = target.dataset.courseField, value = target.value;
  if (field === 'weekday') draft.weekday = value ? Number(value) : null;
  else if (field === 'durationMin') draft.durationMin = value ? Number(value) : null;
  else if (field === 'weeks') {
    draft.weeksText = value;
    try { draft.weeks = parseWeeks(value, state.term?.totalWeeks || 0); }
    catch { draft.weeks = []; }
  } else if (field === 'periods') {
    draft.periodsText = value;
    try { draft.periods = parsePeriodText(value); }
    catch { draft.periods = []; }
  } else if (field === 'timeMode') draft.timeMode = value; else if (field === 'title') draft.title = value.slice(0, 80);
  else if (field === 'start') draft.start = value;
  else if (field === 'location') draft.location = value.slice(0, 100);
}

function refreshCourseDraftRows() {
  if (ui.sheet?.type !== 'courses' || !ui.sheet.courseDrafts) return;
  const totalWeeks = state.term?.totalWeeks || 0;
  const issues = ui.sheet.courseDrafts.map(d => courseDraftIssue(d, { totalWeeks, schedule: courseEffectiveSchedule() }));
  document.querySelectorAll('[data-course-row]').forEach(row => {
    const index = Number(row.dataset.courseRow);
    const issue = issues[index] || '';
    row.classList.toggle('error', Boolean(issue));
    let note = row.querySelector('.course-image-issue');
    if (issue) {
      if (!note) { note = document.createElement('div'); note.className = 'course-image-issue'; row.appendChild(note); }
      note.textContent = issue;
    } else if (note) note.remove();
  });
  const confirm = document.querySelector('[data-action="confirm-course-image"]');
  if (confirm) confirm.disabled = Boolean(ui.sheet.courseBusy || ui.sheet.courseTermDirty || issues.some(Boolean));
}

function deleteCourseDraft(index) {
  if (ui.sheet?.type !== 'courses' || !Number.isInteger(index)) return;
  if (!ui.sheet.courseDrafts) return;
  ui.sheet.courseDrafts.splice(index, 1);
  renderSheet();
}

function confirmCourseImage() {
  if (!requireTimetableUi()) return;
  if (ui.sheet?.type !== 'courses' || !ui.sheet.courseDrafts?.length) return;
  if (ui.sheet.courseTermDirty) { ui.sheet.courseError = tr('学期有未保存修改，先更新学期'); renderSheet(); return; }
  const termStart = document.getElementById('course-term-start')?.value || '';
  const termWeeks = Number(document.getElementById('course-term-weeks')?.value);
  if (!state.term || termStart !== state.term.startDate || termWeeks !== state.term.totalWeeks) {
    ui.sheet.courseError = tr('学期有未保存的修改，请先更新学期再确认');
    renderSheet();
    return;
  }
  if (ui.sheet.courseBase !== app.courses.importVersion()) {
    ui.sheet.courseError = tr('课程、学期或作息已变化，请重新识别或核对');
    renderSheet();
    return;
  }
  try {
    const drafts = ui.sheet.courseDrafts;
    const scheduleDraft = ui.sheet.courseScheduleDraft || null;
    const issues = drafts.map(d => courseDraftIssue(d, { totalWeeks: state.term?.totalWeeks || 0, schedule: scheduleDraft || state.courseSchedule }));
    if (issues.some(Boolean)) { ui.sheet.courseError = tr('还有未补全的识别行'); renderSheet(); return; }
    const result = app.courses.importBatch(drafts, { expected: ui.sheet.courseBase, replaceAll: true, schedule: scheduleDraft });
    closeSheet();
    toast(tr('已导入') + ' ' + result.value + ' ' + tr('门课程'), contentUndoAction(result.undo, tr('已恢复原课表与作息')), { persistent: true });
    render();
  } catch (e) {
    ui.sheet.courseError = errorMessage(e);
    renderSheet();
  }
}

function courseTotalWeeks() {
  return state.term ? state.term.totalWeeks : 0;
}
function courseEffectiveSchedule() {
  return ui.sheet?.courseScheduleDraft || state.courseSchedule;
}

async function handleCourseFile(file) {
  if (!requireTimetableUi()) return;
  if (!file || ui.sheet?.type !== 'courses') return;
  const sheet = ui.sheet;
  const seq = (sheet.courseFileSeq || 0) + 1;
  sheet.courseFileSeq = seq;
  const expected = app.courses.importVersion();
  sheet.courseReplace = false;
  sheet.courseError = null;
  sheet.coursePreview = null;
  sheet.courseDrafts = null;
  sheet.courseFileName = file.name || '';
  renderSheet();
  try {
    if (file.size > COURSE_FILE_BYTES) throw new Error(tr('文件超过 200 KB'));
    const buffer = await file.arrayBuffer();
    if (ui.sheet !== sheet || sheet.courseFileSeq !== seq || sheet.courseView !== 'csv' || !timetableOn()) return;
    if (expected !== app.courses.importVersion()) throw new Error(tr('课程、学期或作息已变化，请重新选择文件。'));
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch {
      try { text = new TextDecoder('gbk', { fatal: true }).decode(buffer); }
      catch { throw new Error(tr('无法读取文字，请将课表另存为 UTF-8 文件。')); }
    }
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const preview = previewCoursesCsv(text, {
      totalWeeks: courseTotalWeeks(), schedule: state.courseSchedule, existing: state.courses
    });
    if (ui.sheet !== sheet || sheet.courseFileSeq !== seq || sheet.courseView !== 'csv' || !timetableOn()) return;
    sheet.courseFileName = file.name || '';
    sheet.courseBase = expected;
    sheet.coursePreview = preview;
  } catch (e) {
    if (ui.sheet !== sheet || sheet.courseFileSeq !== seq || sheet.courseView !== 'csv') return;
    sheet.courseDrafts = null;
    sheet.coursePreview = null;
    sheet.courseError = errorMessage(e);
  }
  if (ui.sheet === sheet && sheet.courseFileSeq === seq && sheet.courseView === 'csv' && timetableOn()) {
    renderSheet();
    const result = OVERLAY.querySelector(sheet.coursePreview ? '.course-csv' : '.form-error.show');
    result?.focus({ preventScroll: true });
    result?.scrollIntoView({ block: 'nearest' });
  }
}

function saveCourseTerm() {
  if (!requireTimetableUi()) return;
  if (ui.sheet?.type !== 'courses') return;
  try {
    const start = document.getElementById('course-term-start')?.value || '';
    const totalWeeks = Number(document.getElementById('course-term-weeks')?.value);
    app.courses.setTerm({ startDate: start, totalWeeks });
    invalidateCourseImage(true);
    ui.sheet.courseTermDraft = { startDate: state.term.startDate, totalWeeks: state.term.totalWeeks };
    ui.sheet.courseTermDirty = false;
    ui.sheet.courseError = null;
    ui.sheet.coursePreview = null;
    ui.sheet.courseDrafts = null;
    toast(tr('学期已保存'));
    render();
    renderSheet();
  } catch (e) {
    ui.sheet.courseError = errorMessage(e);
    renderSheet();
  }
}

function confirmCourseImport() {
  if (!requireTimetableUi()) return;
  const sheet = ui.sheet;
  if (sheet?.type !== 'courses' || sheet.courseView !== 'csv' || !sheet.coursePreview) return;
  if (sheet.courseTermDirty) { sheet.courseError = tr('学期有未保存修改，先更新学期'); renderSheet(); return; }
  const choice = csvSelection(sheet.coursePreview, sheet.courseReplace);
  if (!choice.allowed) return;
  try {
    const result = app.courses.importBatch(choice.drafts, { expected: sheet.courseBase, replaceAll: choice.replacing });
    closeSheet();
    toast((choice.replacing ? tr('已替换为') + ' ' : tr('已新增') + ' ') + result.value + ' ' + tr('门课程'),
      contentUndoAction(result.undo, tr('已恢复原课表')), { persistent: true });
    render();
  } catch (e) {
    sheet.courseError = errorMessage(e);
    if (e.code === 'STALE') sheet.coursePreview = null;
    renderSheet();
    toast(sheet.courseError);
  }
}

function addCourse() {
  if (!requireTimetableUi()) return;
  if (ui.sheet?.type !== 'courses') return;
  if (ui.sheet.courseTermDirty) { ui.sheet.courseError = tr('学期有未保存修改，先更新学期'); renderSheet(); return; }
  try {
    const values = {
      title: document.getElementById('manual-course-title')?.value || '',
      weekday: Number(document.getElementById('manual-course-day')?.value),
      location: document.getElementById('manual-course-place')?.value || '',
      timeMode: document.getElementById('manual-course-mode')?.value || 'fixed',
      periods: document.getElementById('manual-course-periods')?.value || '',
      start: document.getElementById('manual-course-start')?.value || '',
      end: document.getElementById('manual-course-end')?.value || '',
      weeks: document.getElementById('manual-course-weeks')?.value || ''
    };
    app.courses.add([parseCourseManual(values, { totalWeeks: courseTotalWeeks(), schedule: state.courseSchedule })]);
    ui.sheet.courseError = null;
    toast(tr('已加入课表'));
    render();
    // 提交成功：回到空草稿，不把刚提交的课程名等旧值写回新表单。
    renderSheet({ resetInputs: true });
  } catch (e) {
    ui.sheet.courseError = errorMessage(e);
    renderSheet();
  }
}

function deleteCourse(courseId) {
  if (!requireTimetableUi()) return;
  try {
    const result = app.courses.removeWithUndo(courseId);
    if (ui.sheet?.courseView === 'csv') invalidateCourseImage(false);
    toast(tr('课程已删除'), contentUndoAction(() => { result.undo(); if (ui.sheet?.type === 'courses') renderSheet(); }, tr('已恢复课程')));
    render();
    renderSheet();
  } catch (e) { toast(errorMessage(e)); }
}

function clearCourses() {
  if (!requireTimetableUi()) return;
  try {
    const result = app.courses.clearWithUndo();
    closeSheet();
    toast(tr('课表已清空'), contentUndoAction(result.undo, tr('已恢复原课表')), { persistent: true });
    render();
  } catch (e) { toast(errorMessage(e)); }
}

function navigate(route) {
  if (!ROUTES.includes(route)) route = 'today';
  if (route === ui.route) { window.scrollTo(0, 0); return; }
  location.hash = '#/' + route;
}

function onHashChange() {
  const next = routeFromHash();
  if (next === ui.route) return;
  closeSheet();
  ui.lifePanel = pendingLifeCreation?.route === next ? pendingLifeCreation.panel : null;
  pendingLifeCreation = null;
  ui.ai.includeMemos = false;
  ui.ai.review = null;
  ui.route = next;
  ui.trail = enterRoute(ui.trail, next);
  invalidateSettingsTest(true);
  if (next === 'settings') {
    ui.settingsDraft = null;
    ui.settingsError = null;
    ui.settingsTest = null;
    ensureSettingsDraft(true);
  }
  render({ animate: true, keepScroll: false });
}

/* 刷新责任划分：提交者自己调用 render() 为同步主路径；store 通知只做“兜底”渲染，
   并合并到微任务里——同一次提交中两者并发时最终只重建一次主页面。 */
let pendingStoreRender = false;
let storeRenderScheduled = false;
let suppressStoreRender = false;

function onStoreChange(next, nextStatus) {
  state = next;
  status = nextStatus;
  if (changingAppearance) { applyTheme(); return; }
  if (!nextStatus.error && !nextStatus.persistenceBlocked) {
    for (const [kind, pending] of submittedDrafts) {
      if (next[kind === 'plan' ? 'plans' : 'memos'].some(row => row.id === pending.id)) {
        if (draftCache.get(kind).revision === pending.revision) draftCache.clear(kind);
        submittedDrafts.delete(kind);
      }
    }
  }
  applyTheme();
  syncNativeReminders();
  if (!nextStatus.error && !nextStatus.persistenceBlocked) lifeNative.sync();
  scheduleStoreRender();
}

function scheduleStoreRender() {
  if (suppressStoreRender) return;   // 本次任务里已由提交者自己渲染过
  pendingStoreRender = true;
  if (storeRenderScheduled) return;
  storeRenderScheduled = true;
  queueMicrotask(() => {
    storeRenderScheduled = false;
    if (!pendingStoreRender) return;      // 已被提交者自己的同步 render 消费
    pendingStoreRender = false;
    if (ui.lifePanel || ['rewards', 'routines', 'steps', 'wish-stats'].includes(ui.route) && document.activeElement?.closest('form[data-form^="life-"]')) return;
    render({ preserveLifeForms: true });
  });
}

function onDocumentClick(event) {
  // 记录打开来源：detail===0 表示由键盘触发（Enter/空格），否则视为指针/触摸。
  sheetState.pointerOpened = event.detail !== 0;
  const target = event.target.closest('[data-action], [data-nav]');
  if (!target) return;
  if (target.dataset.nav) { event.preventDefault(); navigate(target.dataset.nav); return; }
  const action = target.dataset.action;
  if (action === 'life-step-tap') { event.preventDefault(); completeSmallStep(target); return; }
  if (action === 'life-step-reverse') { event.preventDefault(); try { app.steps.undoLast(target.dataset.id || state.life.selectedStepId); render(); toast(tr('已撤销上一次，积分已扣回')); } catch (e) { toast(errorMessage(e)); } return; }
  if (action === 'life-achievement') { event.preventDefault(); maybeCelebrateWish(true); return; }
  if (action === 'life-achievement-close') { achievementDialog?.close(); return; }
  if (action === 'life-claim-current') { try { app.rewards.claim(); achievementDialog?.close(); render(); toast(tr('心愿已收进历史。下一份期待，从 0 开始')); } catch (e) { toast(errorMessage(e)); } return; }
  if (action === 'life-notifications') { try { toast(lifeNative.toggle() ? tr('日常提醒已开启；后台提醒需允许系统通知') : tr('日常提醒已关闭')); } catch (e) { toast(errorMessage(e)); } return; }
  if (action === 'life-overlay') { try { if (!window.RixuNative?.toggleLifeOverlay) throw Error(tr('仅 Android 安装包支持悬浮提示')); const result = JSON.parse(window.RixuNative.toggleLifeOverlay()); toast(result.needsPermission ? tr('请在系统设置允许悬浮窗，返回后再次点击开启') : result.enabled ? tr('实验性悬浮提示已开启，需同时开启日常提醒') : tr('悬浮提示已关闭')); } catch (e) { toast(errorMessage(e)); } return; }
  if (action === 'life-overlay-test') { window.RixuNative?.testLifeOverlay?.(); return; }
  if (objectiveController.click(target)) { event.preventDefault(); return; }
  if (lifeController.click(target)) { event.preventDefault(); return; }
  const id = target.dataset.id || '';
  const value = target.dataset.value || '';
  if (!action) return;
  if (action.startsWith('ledger-')) { handleLedgerAction(action, id); return; }
  if (action.includes('important-day')) { handleImportantDayAction(action, id); return; }
  if (action === 'save-reminders') { saveReminderSettings(); return; }
  if (action === 'test-reminder') { void reminderController.test().catch(e => toast(errorMessage(e))); return; }
  switch (action) {
    case 'close-sheet': closeSheet(); break;
    case 'capture': openCapture(); break;
    case 'plan-completion-points': { const input = document.getElementById('plan-completion-points'); if (input && !input.disabled) input.value = value; break; }
    case 'clear-new-draft': clearNewDraft(); break;
    case 'new-plan': if (ui.sheet?.type === 'capture') closeSheet(); openPlanSheet(null); break;
    case 'open-plan': openPlanSheet(id); break;
    case 'toggle-plan': togglePlan(id, target.dataset.date || undefined); break;
    case 'delete-plan': {
      const plan = state.plans.find(p => p.id === id);
      if (plan) { openSheet({ type: 'confirm-delete-plan', plan }); }
      break;
    }
    case 'confirm-delete-plan': {
      try {
        const removed = app.plans.remove(id);
        closeSheet();
        toast(tr('计划已删除'), async () => { app.plans.restore(removed); render(); });
        render();
      } catch (e) { toast(errorMessage(e)); }
      break;
    }
    case 'new-memo': if (ui.sheet?.type === 'capture') closeSheet(); openMemoSheet(null); break;
    case 'capture-routine': openLifeCreation('routines', { type: 'routine-form', id: null }); break;
    case 'capture-step': openLifeCreation('steps', { type: 'steps', newForm: true, tabId: null }); break;
    case 'open-memo': openMemoSheet(id); break;
    case 'toggle-memo-pin': toggleMemoPin(id); break;
    case 'delete-memo': {
      const memo = state.memos.find(m => m.id === id);
      if (memo) { openSheet({ type: 'confirm-delete-memo', memo }); }
      break;
    }
    case 'confirm-delete-memo': {
      try {
        const removed = app.memos.remove(id);
        closeSheet();
        toast(tr('备忘已删除'), async () => { app.memos.restore(removed); render(); });
        render();
      } catch (e) { toast(errorMessage(e)); }
      break;
    }
    case 'clear-plan-search': ui.planQuery = ''; ui.listLimits = {}; render(); document.getElementById('plan-search')?.focus({ preventScroll: true }); break;
    case 'set-plan-filter': ui.planFilter = value; ui.listLimits = {}; render(); break;
    case 'more-rows': {
      if (!['overdue', 'today', 'tomorrow', 'week', 'later', 'done', 'longterm', 'unscheduled', 'memos', 'timeline'].includes(value)) break;
      const selector = value === 'timeline' ? '#today-timeline .tl-row .tl-title'
        : value === 'memos' ? '#memo-list .memo-main' : '.plan-group.' + value + ' .plan-main';
      const previousRows = ROOT.querySelectorAll(selector).length;
      ui.listLimits[value] = listLimit(ui, value) + LIST_BATCH;
      refreshListResults(value === 'timeline' ? 'today' : value === 'memos' ? 'memos' : 'plans');
      // The old button was removed. Keyboard users continue from the first new item.
      const firstNew = ROOT.querySelectorAll(selector)[previousRows];
      const nextMore = ROOT.querySelector('[data-action="more-rows"][data-value="' + value + '"]');
      (event.detail === 0 ? firstNew : nextMore || firstNew)?.focus({ preventScroll: true });
      break;
    }
    case 'clear-memo-search': ui.memoQuery = ''; ui.listLimits.memos = LIST_BATCH; render(); break;
    case 'open-courses':
      if (!requireTimetableUi()) break;
      openSheet({ type: 'courses', courseView: 'csv', coursePreview: null, courseError: null, courseFileName: '', courseFileSeq: 0, courseImages: [], courseDrafts: null, courseWarnings: [], courseScheduleCandidate: null, courseScheduleDraft: null, courseUnresolved: [], courseBusy: false, courseSeq: 0, courseTermDraft: null, courseTermDirty: false });
      break;
    case 'course-view':
      if (ui.sheet?.type === 'courses') {
        if (ui.sheet.courseView === 'image' && value !== 'image') invalidateCourseImage(true);
        if (ui.sheet.courseView !== value) {
          ui.sheet.courseFileSeq = (ui.sheet.courseFileSeq || 0) + 1;
          ui.sheet.coursePreview = null;
          ui.sheet.courseFileName = '';
          if (ui.sheet.courseView === 'csv') ui.sheet.courseDrafts = null;
        }
        ui.sheet.courseView = value; ui.sheet.courseClear = false; renderSheet();
      }
      break;
    case 'save-term': saveCourseTerm(); break;
    case 'save-schedule': saveCourseSchedule(); break;
    case 'use-recognized-schedule':
      if (!ui.sheet?.courseScheduleCandidate) break;
      ui.sheet.courseScheduleDraft = ui.sheet.courseScheduleCandidate;
      ui.sheet.courseError = null;
      toast(tr('已选择识别作息，导入课程时一并保存'));
      renderSheet();
      break;
    case 'clear-recognized-schedule':
      if (ui.sheet?.type !== 'courses') break;
      ui.sheet.courseScheduleDraft = null;
      ui.sheet.courseError = null;
      renderSheet();
      break;
    case 'use-default-schedule':
      try {
        const reviewed = ui.sheet.courseBase === app.courses.importVersion();
        app.courses.setSchedule(DEFAULT_COURSE_SCHEDULE);
        if (ui.sheet.courseView === 'csv') invalidateCourseImage(false);
        else if (reviewed) ui.sheet.courseBase = app.courses.importVersion();
        ui.sheet.courseError = null;
        toast(tr('已填入参考冬夏作息'));
        render();
        renderSheet();
      }
      catch (e) { ui.sheet.courseError = errorMessage(e); renderSheet(); }
      break;
    case 'start-course-recognition': startCourseRecognition(); break;
    case 'cancel-course-recognition': cancelCourseRecognition(); break;
    case 'confirm-course-image': confirmCourseImage(); break;
    case 'delete-course-draft': deleteCourseDraft(Number(id)); break;
    case 'remove-course-image': removeCourseImage(Number(id)); break;
    case 'move-course-image': moveCourseImage(Number(id), Number(target.dataset.dir)); break;
    case 'confirm-course-import': confirmCourseImport(); break;
    case 'add-course': addCourse(); break;
    case 'delete-course': deleteCourse(id); break;
    case 'ask-clear-courses': if (ui.sheet?.type === 'courses') { ui.sheet.courseClear = true; renderSheet(); } break;
    case 'cancel-clear-courses': if (ui.sheet?.type === 'courses') { ui.sheet.courseClear = false; renderSheet(); } break;
    case 'clear-courses': clearCourses(); break;
    case 'go-settings': navigate('settings'); break;
    case 'go-plans': navigate('plans'); break;
    case 'save-settings': saveSettings(); break;
    case 'test-ai': testConnection(); break;
    case 'toggle-key': {
      const input = document.getElementById('api-key');
      if (!input) break;
      const visible = input.type === 'text';
      input.type = visible ? 'password' : 'text';
      const b = target;
      b.innerHTML = visible
        ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.7"/></svg>'
        : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 6.2A11 11 0 0 1 12 6c6.5 0 10 6 10 6a18 18 0 0 1-3 3.4"/><path d="M6.1 7.4A18 18 0 0 0 2 12s3.5 6 10 6a11 11 0 0 0 4.4-.9"/></svg>';
      b.setAttribute('aria-label', visible ? tr('显示 Key') : tr('隐藏 Key'));
      break;
    }
    case 'clear-key':
      invalidateSettingsTest(true);
      ensureSettingsDraft(false);
      ui.settingsDraft.apiKey = '';
      ui.settingsDraft.clearKey = true;
      ui.settingsTest = { tone: '', text: tr('保存设置后清除 Key') };
      render();
      break;
    case 'set-theme': changeAppearance('theme', value); break;
    case 'export-data': openExport(); break;
    case 'export-before-upgrade': openExport(true); break;
    case 'import-data': openImport(); break;
    case 'clear-data': openClear(); break;
    case 'save-backup': void saveExport(target); break;
    case 'copy-export': void copyExport(); break;
    case 'check-import': checkImport(); break;
    case 'confirm-import': confirmImport(); break;
    case 'confirm-clear': confirmClear(); break;
    case 'copy-raw': copyRaw(); break;
    case 'retry-save': retrySave(); break;
    case 'replace-storage': openSheet({ type: 'replace-storage' }); break;
    case 'confirm-replace': confirmReplaceStorage(); break;
    case 'generate-ai': generateAi(); break;
    case 'cancel-ai': cancelAi(); break;
    case 'view-decision': ui.ai.decisionId = id; ui.ai.error = null; ui.ai.errorRaw = null; ui.ai.preview = null; ui.ai.rejected = null; render(); break;
    case 'apply-preview': openApplyPreview(); break;
    case 'confirm-apply': confirmApply(); break;
    case 'undo-decision': undoDecision(id); break;
    case 'copy-decision': copyDecision(id); break;
    default: break;
  }
}

let ledgerController = null;
let ledgerPreparing = 0;
function stopLedgerWork() {
  ledgerPreparing++;
  ledgerController?.abort(); ledgerController = null;
  for (const image of ui.sheet?.images || []) releaseCourseImage(image);
}
function openLedger(mode, extra = {}) {
  openSheet({ type: 'ledger', mode, images: [], candidates: [], warnings: [], ...extra });
}
async function prepareLedgerImages(files) {
  const owner = ui.sheet;
  const token = ++ledgerPreparing;
  if (!owner || owner.type !== 'ledger') return;
  owner.error = null;
  const chosen = Array.from(files || []);
  if (chosen.length + owner.images.length > 6) { owner.error = tr('一次最多选择 6 张图片'); renderSheet(); return; }
  owner.busy = true; renderSheet();
  try {
    for (const file of chosen) {
      const image = await prepareCourseImage(file, { isCurrent: () => ui.sheet === owner && token === ledgerPreparing });
      if (ui.sheet !== owner || token !== ledgerPreparing) { releaseCourseImage(image); return; }
      if ([...owner.images, image].reduce((sum, img) => sum + img.dataUrl.length, 0) > 1_400_000) {
        releaseCourseImage(image); throw Error(tr('这批图片太大，请减少张数或裁剪后重试'));
      }
      owner.images.push({ ...image, name: file.name });
    }
    owner.candidates = [];
  } catch (e) { if (ui.sheet === owner && token === ledgerPreparing) owner.error = errorMessage(e); }
  finally { if (ui.sheet === owner && token === ledgerPreparing) { owner.busy = false; renderSheet(); } }
}
async function recognizeLedgerImages() {
  const owner = ui.sheet;
  if (owner?.type !== 'ledger' || owner.busy) return;
  ledgerController = new AbortController(); const controller = ledgerController;
  owner.busy = true; owner.error = null; renderSheet();
  try {
    const result = await app.recognizeReceipt({ images: owner.images }, { signal: controller.signal });
    if (ui.sheet !== owner || controller.signal.aborted) return;
    owner.candidates = result.candidates; owner.warnings = result.warnings;
  } catch (e) { if (ui.sheet === owner && !controller.signal.aborted) owner.error = errorMessage(e); }
  finally { if (ui.sheet === owner && ledgerController === controller) { owner.busy = false; ledgerController = null; renderSheet(); } }
}
function ledgerEntryValues(data, prefix = '') {
  const get = name => String(data.get(prefix + name) || '');
  return { type: get('type'), title: get('title'), amountCents: parseLedgerAmount(get('amount')),
    currency: get('currency'), date: get('date'), time: get('time'), accountId: get('accountId'),
    toAccountId: get('toAccountId') || null, category: get('category'), note: get('note'), sourceKey: get('sourceKey') };
}
function submitLedger(form) {
  const data = new FormData(form), kind = form.dataset.form;
  try {
    if (kind === 'ledger-month') { const month = String(data.get('month')); if (!validDate(month + '-01')) throw Error(tr('请选择有效月份')); ui.ledgerMonth = month; ui.ledgerLimit = 40; render(); return; }
    if (kind === 'ledger-images') { void prepareLedgerImages(form.querySelector('[type="file"]')?.files); return; }
    if (kind === 'ledger-account') {
      const values = { name: String(data.get('name') || ''), currency: String(data.get('currency') || ''), openingBalanceCents: parseLedgerAmount(String(data.get('openingBalance') || '0'), { signed: true }) };
      const id = ui.sheet?.account?.id || '';
      if (id) app.ledger.updateAccount(id, values); else app.ledger.createAccount(values);
    } else if (kind === 'ledger-entry') {
      const values = ledgerEntryValues(data), id = ui.sheet?.entry?.id || '';
      if (id) app.ledger.update(id, values); else app.ledger.create(values);
    } else if (kind === 'ledger-batch') {
      ui.sheet.candidates = (ui.sheet.candidates || []).map((candidate, i) => {
        const prefix = 'candidates.' + i + '.', next = { ...candidate, selected: !!data.get(prefix + 'selected') };
        for (const key of ['title', 'type', 'amount', 'currency', 'date', 'time', 'accountId', 'toAccountId', 'category', 'note', 'sourceKey']) next[key] = String(data.get(prefix + key) || '');
        try { next.amountCents = parseLedgerAmount(next.amount); } catch { next.amountCents = null; }
        return next;
      });
      const values = ui.sheet.candidates.flatMap((candidate, i) => candidate.selected ? [ledgerEntryValues(data, 'candidates.' + i + '.')] : []);
      app.ledger.confirmBatch(values);
    } else return;
    closeSheet(); toast(tr('账本已保存')); render();
  } catch (e) { if (kind === 'ledger-batch' && ui.sheet) { ui.sheet.error = errorMessage(e); renderSheet(); } else setFormError(errorMessage(e)); }
}
function handleLedgerAction(action, id) {
  try {
    if (action === 'ledger-new-entry') openLedger('entry');
    else if (action === 'ledger-edit-entry') openLedger('entry', { entry: state.ledger.entries.find(e => e.id === id) });
    else if (action === 'ledger-accounts') openLedger('accounts');
    else if (action === 'ledger-new-account') openLedger('accounts', { account: null });
    else if (action === 'ledger-edit-account') openLedger('accounts', { account: state.ledger.accounts.find(a => a.id === id) });
    else if (action === 'ledger-import') openLedger('import');
    else if (action === 'ledger-start-recognition') void recognizeLedgerImages();
    else if (action === 'ledger-cancel-recognition') { ledgerPreparing++; ledgerController?.abort(); ledgerController = null; if (ui.sheet) { ui.sheet.busy = false; renderSheet(); } }
    else if (action === 'ledger-remove-image' && ui.sheet?.type === 'ledger' && !ui.sheet.busy) { const image = ui.sheet.images.splice(Number(id), 1)[0]; if (image) releaseCourseImage(image); ui.sheet.candidates = []; renderSheet({ resetInputs: true }); }
    else if (action === 'ledger-more') { ui.ledgerLimit = (ui.ledgerLimit || 50) + 50; render(); }
    else if (action === 'ledger-delete-entry' || action === 'ledger-delete-account') {
      openSheet({ type: 'ledger-delete', id, account: action === 'ledger-delete-account' });
    } else if (action === 'ledger-confirm-delete') {
      if (ui.sheet.account) app.ledger.removeAccount(ui.sheet.id); else app.ledger.remove(ui.sheet.id);
      closeSheet(); toast(tr('已删除')); render();
    }
  } catch (e) { if (ui.sheet) setFormError(errorMessage(e)); else toast(errorMessage(e)); }
}

function handleImportantDayAction(action, id) {
  try {
    const importantDay = state.importantDays.find(d => d.id === id);
    if (action === 'new-important-day') openSheet({ type: 'important-day' });
    else if (action === 'edit-important-day' && importantDay) openSheet({ type: 'important-day', importantDay });
    else if (action === 'delete-important-day' && importantDay) openSheet({ type: 'important-day-delete', importantDay });
    else if (action === 'confirm-delete-important-day') {
      const removed = app.importantDays.remove(id); closeSheet();
      toast(tr('重要日已删除'), () => { app.importantDays.restore(removed); render(); }); render();
    }
  } catch (e) { setFormError(errorMessage(e)); }
}
function submitImportantDay(form) {
  try {
    const values = Object.fromEntries(new FormData(form));
    if (form.dataset.mode === 'edit') app.importantDays.update(form.dataset.id, values); else app.importantDays.create(values);
    closeSheet(); toast(tr('重要日已保存')); render();
  } catch (e) { setFormError(errorMessage(e)); }
}
const reminderController = createPlanReminderController({
  isForeground: () => !document.hidden && !ui.sheet && !document.querySelector('dialog[open]') && !status?.persistenceBlocked,
  onReminder: reminder => showPlanReminderDialog(reminder, { onOpen: ({ id }) => { navigate('plans'); setTimeout(() => openPlanSheet(id), 0); } })
});
let reminderTimer = null;
let nativeReminderSnapshot = '';
function checkReminders() {
  try { if (!status?.error && !status?.persistenceBlocked) { app?.rewards.freeze(); app?.routines.materialize(); } } catch (e) { toast(errorMessage(e)); }
  if (!status?.error && !status?.persistenceBlocked) { lifeNative.sync(); if (!ui.sheet) void lifeNative.check().catch(e => toast(errorMessage(e))); }
  if (state?.settings.reminderEnabled) void reminderController.check(state.plans, new Date(), state.settings.reminderLeadMin).catch(e => toast(errorMessage(e)));
}
function syncNativeReminders(force = false) {
  if (!state || status?.persistenceBlocked || status?.error || typeof window.RixuNative?.syncPlanReminders !== 'function') return;
  const settings = state.settings;
  const snapshot = JSON.stringify([settings.reminderEnabled, settings.reminderLeadMin, state.plans]);
  if (!force && snapshot === nativeReminderSnapshot) return;
  try {
    const plans = settings.reminderEnabled ? state.plans : [];
    let result;
    for (const days of [30, 7, 1]) {
      try { result = reminderController.syncNative(plans, new Date(), settings.reminderLeadMin, days); break; }
      catch (e) { if (days === 1 || !/256/.test(e.message)) throw e; }
    }
    if (result?.ok) nativeReminderSnapshot = snapshot;
    else if (result?.error !== 'UNSUPPORTED') throw Error(result?.error || tr('系统提醒同步失败'));
  } catch (e) { toast(tr('系统提醒未同步：') + errorMessage(e)); }
}
function saveReminderSettings() {
  try {
    const enabled = !!document.querySelector('#reminder-enabled')?.checked;
    const leadMin = Number(document.querySelector('#reminder-lead')?.value);
    app.store.update(s => { s.settings.reminderEnabled = enabled; s.settings.reminderLeadMin = leadMin; }, { requirePersist: true });
    if (enabled) {
      const result = reminderController.requestPermission();
      toast(result.error === 'UNSUPPORTED' ? tr('前台提醒已开启；网页关闭后无法提醒') : result.enabled ? tr('计划提醒已开启') : tr('前台提醒已开启，请允许系统通知'));
    } else toast(tr('计划提醒已关闭'));
    syncNativeReminders(true); checkReminders(); render();
  } catch (e) { toast(errorMessage(e)); }
}

function onDocumentSubmit(event) {
  const form = event.target;
  if (!form || !form.dataset || !form.dataset.form) return;
  event.preventDefault();
  if (objectiveController.submit(form)) return;
  if (lifeController.submit(form)) return;
  if (form.dataset.form === 'important-day') submitImportantDay(form);
  else if (form.dataset.form.startsWith('ledger-')) submitLedger(form);
  else if (form.dataset.form === 'plan-complete') submitPlanCompletion(form);
  else if (form.dataset.form === 'plan') submitPlan(form);
  else if (form.dataset.form === 'memo') submitMemo(form);
}

function onDocumentInput(event) {
  const target = event.target;
  if (!target) return;
  if (target.id === 'course-term-start' || target.id === 'course-term-weeks') {
    if (ui.sheet?.type === 'courses') updateCourseTermDraft();
    return;
  }
  if (target.id === 'import-json' && ui.sheet?.type === 'import') {
    ui.sheet.importText = target.value;
    ui.sheet.importFileName = '';
    const fileStatus = OVERLAY.querySelector('[data-backup-status]');
    if (fileStatus) fileStatus.textContent = tr('JSON 已编辑，请点击检查 JSON');
    if (ui.sheet.importPreview) {
      ui.sheet.importPreview = null;
      ui.sheet.error = null;
      document.querySelector('.sheet .import-preview')?.remove();
      const confirm = document.querySelector('.sheet [data-action="confirm-import"]');
      if (confirm) confirm.disabled = true;
    }
    return;
  }
  if (searchInputRoute(target)) {
    updateSearchInput(target, event.isComposing);
    return;
  }
  if (target.matches('[data-draft]')) {
    ensureSettingsDraft(false);
    if (target.dataset.draft === 'apiBaseUrl' && target.value !== ui.settingsDraft.apiBaseUrl) {
      ui.settingsDraft.apiKey = '';
      const field = document.getElementById('api-key');
      if (field) field.value = '';
    }
    ui.settingsDraft[target.dataset.draft] = target.value;
    const targetHint = document.querySelector('[data-test-target]');
    if (targetHint) targetHint.textContent = testTargetText(ui.settingsDraft);
    if (target.dataset.draft === 'apiKey' && target.value) ui.settingsDraft.clearKey = false;
    if (target.dataset.draft === 'apiBaseUrl' || target.dataset.draft === 'model' || target.dataset.draft === 'apiKey') {
      invalidateSettingsTest(true);
    }
    return;
  }
  if (target.id === 'memo-body') {
    const counter = document.querySelector('[data-char-count]');
    if (counter) counter.textContent = target.value.length + '/2000';
    return;
  }
  if (target.id === 'plan-date' || target.id === 'plan-start' || target.id === 'plan-duration' || target.id === 'plan-repeat-end' || target.id === 'plan-daily-hours' || target.id === 'plan-daily-minutes') {
    syncRepeatPanel();
    schedulePlanConflict();
  }
}

function onDocumentClickChips(event) {
  const option = event.target.closest('button[data-plan-type], [data-ai-kind], [data-daily-duration]');
  if (option) {
    const form = option.closest('#plan-form');
    if (!form) return;
    if (option.dataset.planType) setPlanType(form, option.dataset.planType);
    if (option.dataset.aiKind) {
      form.querySelector('#plan-daily').checked = option.dataset.aiKind === 'daily';
      if (option.dataset.aiKind === 'once') setPlanType(form, 'ai');
    }
    applyPlanShortcut(form, option);
    syncSchedulePanel({ fillMissing: true }); schedulePlanConflict();
    return;
  }
  const repeatMode = event.target.closest('[data-repeat-mode]');
  if (repeatMode) {
    const form = repeatMode.closest('form');
    form.querySelectorAll('[data-repeat-mode]').forEach(el => {
      const on = el === repeatMode;
      el.classList.toggle('selected', on);
      el.setAttribute('aria-pressed', String(on));
    });
    syncRepeatPanel();
    schedulePlanConflict();
    return;
  }
  const repeatDay = event.target.closest('[data-repeat-day]');
  if (repeatDay) {
    const selected = repeatDay.closest('form').querySelectorAll('[data-repeat-day].selected');
    if (repeatDay.classList.contains('selected') && selected.length === 1) return;
    const on = !repeatDay.classList.contains('selected');
    repeatDay.classList.toggle('selected', on);
    repeatDay.setAttribute('aria-pressed', String(on));
    syncRepeatPanel();
    schedulePlanConflict();
    return;
  }
  const duration = event.target.closest('[data-duration]');
  if (duration) {
    const input = document.getElementById('plan-duration');
    if (input && ui.sheet?.plan?.sourceGoalId) return;
    if (input) input.value = duration.dataset.duration;
    syncSchedulePanel();
    document.querySelectorAll('[data-duration]').forEach(el => el.classList.toggle('selected', el === duration));
    schedulePlanConflict();
    return;
  }
  const shortcut = event.target.closest('[data-date-shortcut]');
  if (shortcut) {
    const input = document.getElementById('plan-date');
    if (input && ui.sheet?.plan?.sourceGoalId) return;
    if (input) input.value = addDays(localDate(new Date()), Number(shortcut.dataset.dateShortcut));
    syncSchedulePanel();
    schedulePlanConflict();
    return;
  }
  const preset = event.target.closest('[data-preset]');
  if (preset) {
    ensureSettingsDraft(false);
    const key = preset.dataset.preset;
    ui.settingsDraft.apiKey = '';
    if (key === 'deepseek') { ui.settingsDraft.apiBaseUrl = 'https://api.deepseek.com'; ui.settingsDraft.model = 'deepseek-chat'; }
    if (key === 'openai') { ui.settingsDraft.apiBaseUrl = 'https://api.openai.com/v1'; ui.settingsDraft.model = 'gpt-4o-mini'; }
    invalidateSettingsTest(true);
    render();
  }
}

function onDocumentChange(event) {
  if (event.target.id === 'display-language') { changeLanguage(event.target); return; }
  if (event.target.matches?.('.palette-choice input:checked')) {
    changeAppearance('palette', event.target.value);
    return;
  }
  const lifeFilter = event.target;
  for (const [attribute, key] of [['data-life-stat-reward', 'lifeStatsReward'], ['data-life-stat-group', 'lifeStatsGroup'], ['data-life-stat-range', 'lifeStatsRange']]) {
    if (lifeFilter.matches?.('[' + attribute + ']')) { ui[key] = lifeFilter.value; render(); return; }
  }
  const target = event.target;
  if (!target) return;
  if (target.id === 'include-ai-memos' && ui.route === 'ai' && !ui.ai.busy) {
    const open = ROOT.querySelector('.ai-scope-data')?.open;
    ui.ai.includeMemos = target.checked;
    render();
    const preview = ROOT.querySelector('.ai-scope-data');
    if (open && preview) preview.open = true;
    document.getElementById('include-ai-memos')?.focus({ preventScroll: true });
    return;
  }
  if (target.id === 'confirm-recover-import' && ui.sheet?.type === 'import') {
    ui.sheet.recoveryConfirmed = target.checked;
    const confirm = OVERLAY.querySelector('[data-action="confirm-import"]');
    if (confirm) confirm.disabled = !target.checked || !ui.sheet.importPreview || ui.sheet.importReading;
    return;
  }
  if (target.id === 'timetable-enabled') {
    setTimetableEnabled(target.checked);
    return;
  }
  if (target.id === 'course-term-start' || target.id === 'course-term-weeks') {
    if (ui.sheet?.type === 'courses') updateCourseTermDraft();
    return;
  }
  if (target.id === 'backup-file') {
    void handleBackupFile(target.files && target.files[0]);
    return;
  }
  if (target.id === 'replace-course-csv' && ui.sheet?.courseView === 'csv' && ui.sheet.coursePreview) {
    ui.sheet.courseReplace = target.checked;
    renderSheet();
    return;
  }
  if (target.id === 'course-file') {
    void handleCourseFile(target.files && target.files[0]);
    return;
  }
  if (target.id === 'course-image') {
    void handleCourseImageFiles(target.files);
    return;
  }
  if (target.hasAttribute?.('data-course-image-role') && ui.sheet?.type === 'courses') {
    updateCourseImageRole(target);
    return;
  }
  if (target.dataset && target.dataset.courseField && ui.sheet?.type === 'courses') {
    updateCourseDraft(target);
    refreshCourseDraftRows();
    return;
  }
  if (target.id === 'plan-daily') { syncDailyPanel(); return; }
  if (target.id === 'plan-ai-today') {
    const form = target.closest('#plan-form');
    if (form) {
      form.dataset.aiTouched = 'true';
      if (target.checked && form.dataset.aiTarget !== localDate()) form.dataset.aiConfirmed = 'yes';
      else if (!target.checked) delete form.dataset.aiConfirmed;
    }
    return;
  }
  if (target.id === 'plan-unscheduled') {
    setPlanType(target.closest('form'), target.checked ? 'backlog' : 'scheduled');
    syncSchedulePanel({ fillMissing: true });
    schedulePlanConflict();
    return;
  }
  if (target.id === 'plan-longterm' || target.id === 'plan-repeat-end' || target.id === 'plan-date') {
    syncRepeatPanel();
    schedulePlanConflict();
  }
}

function onKeyDown(event) {
  if (event.repeat && event.target.closest?.('[data-action="life-step-tap"]')) { event.preventDefault(); return; }
  if (event.key === 'Escape' && ui.sheet) { event.preventDefault(); closeSheet(); return; }
  if (ui.sheet) trapDialogTab(event, OVERLAY.querySelector('[role="dialog"]'));
}

function clockFocusSelector(active) {
  if (!active || !ROOT.contains(active)) return null;
  const attrs = ['data-action', 'data-nav', 'data-id', 'data-date', 'data-value', 'href']
    .filter(key => active.hasAttribute(key));
  if (!attrs.length) return null;
  const scope = active.closest('.head-actions') ? '.head-actions ' : active.closest('.empty') ? '.empty ' : active.closest('main') ? 'main ' : '';
  return scope + active.tagName.toLowerCase() + attrs.map(key => '[' + key + '="' + CSS.escape(active.getAttribute(key)) + '"]').join('');
}

function tick() {
  if (!app || document.hidden || ui.sheet || ui.ai.busy || ui.route === 'settings' || routeFromHash() !== ui.route) return;
  if (renderedMinute === minuteKey() || clockPressActive()) return;
  // There is no live clock on this page. Preserve expanded reviews while reading.
  // The service rechecks the date, provider and payload at send time.
  if (ui.route === 'ai' && renderedMinute.startsWith(localDate() + '/')) return;
  if (['rewards', 'routines', 'steps', 'wish-stats'].includes(ui.route)) {
    if (ui.lifeRenderedDate !== localDate() && !ui.lifePanel && !document.querySelector('dialog[open]')) render({ preserveLifeForms: true });
    return;
  }
  const active = document.activeElement;
  if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
  const selector = clockFocusSelector(active);
  render({ preserveLifeForms: true });
  if (selector && !active.isConnected) {
    const replacement = [...ROOT.querySelectorAll(selector)].find(el => el.getClientRects().length);
    replacement?.focus({ preventScroll: true });
  }
}

function scheduleClockTick() {
  if (clockTimer) clearTimeout(clockTimer);
  clockTimer = null;
  if (document.hidden) return;
  const delay = Math.max(25, 60000 - (Date.now() % 60000));
  clockTimer = setTimeout(() => { clockTimer = null; tick(); scheduleClockTick(); }, delay);
}

function back() {
  if (achievementDialog) { achievementDialog.close(); return true; }
  if (ui.lifePanel) { ui.lifePanel = null; render(); return true; }
  if (ui.sheet) { closeSheet(); return true; }
  const parent = parentRoute(ui.trail);
  if (!parent) return false;
  navigate(parent);
  return true;
}

function init() {
  setLanguage(document.documentElement.lang);
  const missing = capabilityMissing();
  if (missing.length) { renderUnsupported(missing); return; }
  if (!location.hash) {
    try { history.replaceState(null, '', '#/today'); } catch (e) { /* file:// may reject */ }
  }
  ui.route = routeFromHash();
  ui.trail = enterRoute([], ui.route);
  window.RixuBridge = window.RixuBridge || {};
  window.RixuBridge.back = back;
  window.RixuBridge.resolveClipboard = (requestId, ok) => {
    const resolver = clipboardPending.get(requestId);
    if (resolver) { clipboardPending.delete(requestId); resolver(Boolean(ok)); }
  };
  try {
    app = createRixu();
  } catch (e) {
    ROOT.innerHTML = '<main><div class="empty"><div class="empty-title">' + tr('启动失败') + '</div><p class="empty-body">' + esc(errorMessage(e)) + '</p></div></main>';
    return;
  }
  state = app.store.getState();
  status = app.store.getStatus();
  ensureSettingsDraft(true);
  applyLanguage(state.settings.language);
  applyTheme();
  render({ animate: true });
  app.store.subscribe(onStoreChange);
  syncNativeReminders(true);
  reminderTimer = setInterval(checkReminders, 15000);
  checkReminders();
  window.addEventListener('maolingrixu:reminder-permission', event => {
    toast(event.detail?.granted ? tr('系统通知已允许') : tr('系统通知未允许，仍可使用前台弹窗')); syncNativeReminders(true);
  });
  window.addEventListener('maolingrixu:life-open', event => {
    const route = event.detail?.route;
    if (!['rewards', 'routines'].includes(route)) return;
    if (route === 'routines') ui.lifeDate = null;
    navigate(route);
    setTimeout(() => { document.querySelector('[data-life-focus="' + CSS.escape(event.detail?.id || '') + '"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 150);
  });
  window.addEventListener('maolingrixu:reminder-open', event => {
    reminderController.acknowledge(event.detail || {});
    const id = event.detail?.id;
    if (state.plans.some(p => p.id === id)) { navigate('plans'); setTimeout(() => openPlanSheet(id), 0); }
  });
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('pagehide', () => { if (reminderTimer) clearInterval(reminderTimer); if (clockTimer) clearTimeout(clockTimer); clockTimer = null; flushNewDraft(); try { app.dispose(); } catch (e) { /* noop */ } });
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('submit', onDocumentSubmit);
  document.addEventListener('input', onDocumentInput);
  document.addEventListener('compositionstart', event => {
    if (searchInputRoute(event.target)) composingSearchInputs.add(event.target);
  });
  document.addEventListener('compositionend', event => finishSearchComposition(event.target));
  document.addEventListener('change', onDocumentChange);
  document.addEventListener('focusin', event => {
    if (ui.sheet && sheetState.mounted && !OVERLAY.contains(event.target)) {
      OVERLAY.querySelector('[role="dialog"]')?.focus({ preventScroll: true });
    }
  });
  document.addEventListener('click', onDocumentClickChips);
  document.addEventListener('input', scheduleNewDraft);
  document.addEventListener('change', scheduleNewDraft);
  document.addEventListener('click', scheduleNewDraft);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushNewDraft();
    else { applyTheme(); tick(); syncNativeReminders(true); checkReminders(); }
    scheduleClockTick();
  });
  document.addEventListener('focusout', event => {
    if (ROOT.contains(event.target) && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) {
      const target = event.target;
      queueMicrotask(() => { if (searchInputRoute(target)) finishSearchComposition(target); tick(); });
    }
  });
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => { if (state && state.settings.theme === 'system') applyTheme(); };
    if (mq.addEventListener) mq.addEventListener('change', listener);
    else if (mq.addListener) mq.addListener(listener);
  }
  scheduleClockTick();
  document.documentElement.dataset.ready = 'true';
  window.__RIXU_READY__ = true;
}

init();
