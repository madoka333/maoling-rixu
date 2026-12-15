import { languages } from '../i18n/language.js';
import { tr } from '../i18n/index.js';
import { palettes } from '../domain/palettes.js';
import { testTargetText } from '../ui/ai-destination.js';
import { icon } from '../ui/icons.js';
import { pageHead, btn, chip, esc, sheet, field } from '../ui/components.js';
const licenses = typeof __THIRD_PARTY_LICENSES__ === 'undefined' ? [] : __THIRD_PARTY_LICENSES__;

function draftOf(ctx) {
  const stored = ctx.state.settings;
  return ctx.ui.settingsDraft || {
    apiBaseUrl: stored.apiBaseUrl, apiKey: '', model: stored.model, clearKey: false
  };
}

export function renderSettings(ctx) {
  const { state, ui } = ctx;
  const draft = draftOf(ctx);
  const hasKey = Boolean(state.settings.apiKey);
  const onDevice = !!globalThis.RixuNative?.protectApiKey;
  const timetableOn = state.settings.timetableEnabled === true;
  const timetableError = ui.timetableError
    ? '<div class="form-error show">' + esc(ui.timetableError) + '</div>' : '<div class="form-error"></div>';
  const test = ui.settingsTest || null;
  const error = ui.settingsError ? '<div class="form-error show">' + esc(ui.settingsError) + '</div>' : '<div class="form-error"></div>';
  const header = pageHead({
    title: tr('偏好设置'),
    lede: tr('数据保存在本机。换设备前，先保存一份备份。')
  });
  const notices = '<details class="local-notices"><summary>' + tr('离线第三方许可') + '</summary>' +
    licenses.map(item => '<details><summary>' + esc(tr(item.title)) + '</summary><pre>' +
      esc(item.text) + '</pre></details>').join('') + '</details>';

  const aiBlock = '<section class="settings-block"><div class="settings-head"><h2>' + tr('AI 服务') + '</h2><p>' + tr('可选。使用兼容接口时，请填完整地址前缀，包括服务商要求的 /v1。') + '</p></div>' +
    '<div class="settings-body"><form id="settings-form" class="form-stack" data-form="settings">' + error +
    '<label class="field"><span class="field-label">' + tr('服务地址') + ' <span class="hint">HTTPS</span></span>' +
    '<input class="input" name="apiBaseUrl" type="url" value="' + esc(draft.apiBaseUrl) + '" data-draft="apiBaseUrl" placeholder="' + tr('https://api.deepseek.com 或 https://api.openai.com/v1') + '" autocomplete="off" spellcheck="false"></label>' +
    '<div class="preset-row" aria-label="' + tr('快速填入示例') + '"><button type="button" class="choice" data-preset="deepseek">DeepSeek</button><button type="button" class="choice" data-preset="openai">OpenAI</button></div>' +
    '<label class="field"><span class="field-label">API Key <span class="hint">' + tr('可留空') + '</span></span>' +
    '<span class="key-row"><input class="input" id="api-key" name="apiKey" type="password" value="' + esc(draft.apiKey || '') + '" data-draft="apiKey" placeholder="' + (hasKey ? tr('仅原地址可沿用已保存的密钥') : 'sk-…') + '" autocomplete="off" spellcheck="false">' +
    '<button type="button" class="key-reveal" data-action="toggle-key" aria-label="' + tr('显示或隐藏 Key') + '">' + icon('eye', 17) + '</button></span></label>' +
    (hasKey ? '<div class="key-saved"><span>' + icon('shield', 12) + (draft.clearKey ? ' ' + tr('保存后清除 Key') : onDevice ? ' ' + tr('密钥已在本机加密') : ' ' + tr('密钥保存在当前浏览器')) + '</span><button type="button" class="clear-key" data-action="clear-key">' + tr('清除 Key') + '</button></div>' : '') +
    '<label class="field"><span class="field-label">' + tr('模型') + ' <span class="hint">' + tr('必填') + '</span></span><input class="input" name="model" type="text" value="' + esc(draft.model) + '" data-draft="model" placeholder="deepseek-chat" autocomplete="off" spellcheck="false"></label>' +
    '<p class="settings-note">' + (onDevice ? tr('密钥用 Android Keystore 加密。') : tr('浏览器以明文保存密钥，仅建议使用测试数据。')) + ' ' + tr('更改地址会解除原密钥绑定，请重新输入。测试连接可能产生费用。') + '</p>' +
    '<p class="settings-note send-target-note" data-test-target>' + esc(testTargetText(draft)) + '</p>' +
    '</form>' +
    '<div class="test-result ' + (test?.tone || '') + (test ? ' show' : '') + '" data-test-result>' + (test ? esc(test.text) : '') + '</div>' +
    '<div class="settings-actions">' + btn(tr('测试连接'), { action: 'test-ai', variant: 'ghost', iconName: 'wifi' }) + btn(tr('保存设置'), { action: 'save-settings', variant: 'primary', iconName: 'check' }) + '</div>' +
    '</div></section>';

  const timetableBlock = '<section class="settings-block"><div class="settings-head"><h2>' + tr('课表') + '</h2><p>' + tr('按需启用，在今日页查看课程。') + '</p></div>' +
    '<div class="settings-body">' + timetableError +
    '<label class="toggle-row"><input type="checkbox" id="timetable-enabled"' + (timetableOn ? ' checked' : '') + '><span>' + tr('启用课表') + ' <span class="hint">' + tr('开启后，课程时间会参与冲突检查和 AI 安排建议。') + '</span></span></label>' +
    '<p class="settings-note">' + tr('关闭后保留已有课程、学期和作息。') + '</p>' +
    (timetableOn ? '<div class="settings-actions">' + btn(tr('管理课表'), { action: 'open-courses', variant: 'ghost', iconName: 'calendar' }) + '</div>' : '') +
    '</div></section>';

  const reminderBlock = '<section class="settings-block"><div class="settings-head"><h2>' + tr('计划提醒') + '</h2><p>' + tr('只提醒已经安排好时间的待办。') + '</p></div><div class="settings-body">' +
    '<label class="toggle-row"><input id="reminder-enabled" type="checkbox"' + (state.settings.reminderEnabled ? ' checked' : '') + '><span>' + tr('启用计划提醒') + '</span></label>' +
    '<label class="field"><span class="field-label">' + tr('提前分钟') + ' <span class="hint">' + tr('0–1440 分钟') + '</span></span><input id="reminder-lead" class="input" type="number" min="0" max="1440" value="' + esc(state.settings.reminderLeadMin ?? 5) + '"></label>' +
    '<p class="settings-note">' + tr('网页需保持打开。Android 需开启通知，省电设置可能推迟提醒。最多同步未来 30 天内的 256 条提醒。') + '</p>' +
    '<div class="settings-actions">' + btn(tr('保存提醒'), { action: 'save-reminders', variant: 'primary' }) + btn(tr('测试弹窗'), { action: 'test-reminder' }) + '</div></div></section>';

  const themeBlock = '<section class="settings-block appearance"><div class="settings-head"><h2>' + tr('外观') + '</h2><p>' + tr('更改后自动保存到本机') + '</p></div>' +
    '<div class="settings-body"><label class="field language-picker"><span class="field-label">' + tr('界面语言') + '</span>' +
    '<select class="input" id="display-language" dir="ltr">' +
    Object.entries(languages).map(([code, name]) => '<option lang="' + code + '" value="' + code + '"' +
      (code === state.settings.language ? ' selected' : '') + '>' + esc(name) + '</option>').join('') +
    '</select></label><div class="theme-row"><div class="segmented" role="group" aria-label="' + tr('明暗模式') + '">' +
    [['system', tr('跟随系统')], ['light', tr('浅色')], ['dark', tr('深色')]].map(([key, label]) =>
      '<button type="button" aria-pressed="' + (state.settings.theme === key) + '" class="seg-btn' + (state.settings.theme === key ? ' active' : '') + '" data-action="set-theme" data-value="' + key + '">' + label + '</button>'
    ).join('') + '</div></div>' +
    '<fieldset class="palette-options"><legend>' + tr('主题配色') + '</legend><div class="palette-grid">' +
    palettes.map(({ id, name }) => '<label class="palette-choice" data-sample="' + id + '">' +
      '<input type="radio" name="palette" value="' + id + '"' + (state.settings.palette === id ? ' checked' : '') + '>' +
      '<span class="palette-tile"><span aria-hidden="true" class="palette-stripe"></span>' + esc(tr(name)) + '</span></label>'
    ).join('') + '</div></fieldset></div></section>';

  const dataBlock = '<section class="settings-block backup-block"><div class="settings-head"><h2>' + tr('备份与恢复') + '</h2>' +
    '<p>' + tr('Android 和浏览器可互相导入。Windows 版使用独立格式。') + '</p></div>' +
    '<div class="settings-body"><div class="backup-counts">' +
    '<span><b>' + state.plans.length + '</b> ' + tr('项计划') + '</span>' +
    '<span><b>' + state.memos.length + '</b> ' + tr('条备忘') + '</span>' +
    '<span><b>' + state.ledger.entries.length + '</b> ' + tr('笔账目') + '</span></div>' +
    '<div class="data-actions">' +
    btn(tr('导出备份'), { action: 'export-data', variant: 'primary', iconName: 'download' }) +
    btn(tr('导入备份'), { action: 'import-data', variant: 'ghost', iconName: 'upload' }) +
    '</div><p class="settings-note">' + tr('另含课表、目标与投入、日常、心愿、重要日和 AI 建议历史。未提交的草稿与 AI 连接设置不会导出。') + '</p>' +
    '<div class="backup-tools">' +
    btn(tr('导出升级前备份'), { action: 'export-before-upgrade', variant: 'ghost' }) +
    btn(tr('清空计划与备忘'), { action: 'clear-data', variant: 'ghost', iconName: 'trash' }) +
    '</div></div></section>';

  const about = '<section class="settings-block"><div class="settings-head"><h2>' + tr('关于') + '</h2><p>' + tr('猫铃日序 · 本地优先的计划与备忘。') + '</p></div>' +
    '<div class="settings-body">' +
    '<div class="about-row"><span class="k">' + tr('版本') + '</span><span class="v">' + esc(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'development') + (typeof __DEBUG_BUILD__ !== 'undefined' && __DEBUG_BUILD__ ? ' ' + tr('· 调试版') : '') + '</span></div>' +
    '<div class="about-row"><span class="k">' + tr('存储') + '</span><span class="v">' + tr('本机保存 · 新建草稿单独暂存') + '</span></div>' +
    '<div class="about-row"><span class="k">AI</span><span class="v">' + tr('用户自行配置兼容服务，手动发起请求') + '</span></div>' +
    '<div class="about-row"><span class="k">' + tr('网络') + '</span><span class="v">' + tr('应用不设账号，不收集使用统计') + '</span></div>' +
    '<div class="about-row"><span class="k">' + tr('设计') + '</span><span class="v">' + tr('猫铃与记事本 · AI 辅助生成图标') + '</span></div>' +
    notices + '<div class="settings-version">RIXU · ' + esc(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'development') + '</div></div></section>';

  return '<div class="page-enter">' + header + '<div class="settings-stack">' + themeBlock + dataBlock + reminderBlock + timetableBlock + aiBlock + about + '</div></div>';
}

export function renderExportSheet(ctx) {
  let json;
  try { json = ctx.ui.sheet?.legacy ? ctx.app.settings.exportBeforeUpgrade() : ctx.app.settings.export(); }
  catch (e) { return sheet({ title: tr('无法导出'), sub: 'BACKUP', body: '<p>' + esc(e.message) + '</p>', footer: btn(tr('关闭'), { action: 'close-sheet' }) }); }
  const legacy = ctx.ui.sheet?.legacy;
  const bytes = new TextEncoder().encode(json).byteLength;
  const size = bytes >= 1_000_000 ? (bytes / 1_000_000).toFixed(2) + ' MB' : Math.ceil(bytes / 1000) + ' KB';
  return sheet({
    title: legacy ? tr('升级前备份') : tr('导出备份'), sub: 'JSON · ' + size,
    body: '<p class="confirm-copy">' + (legacy ? tr('这份旧版数据不含升级后的修改。') : tr('含日程、备忘、课表、目标、心愿、账本和建议历史。')) +
      tr('文件可能包含私人内容，请保存到可信的位置。') + '</p>' +
      '<p class="backup-exclusion">' + icon('shield', 15) + tr('不含服务地址、模型设置、API Key 和未提交草稿') + '</p>' +
      '<label class="field"><span class="field-label">' + tr('文件预览') + '</span><textarea class="textarea sheet-textarea" id="export-json" readonly>' +
      esc(json) + '</textarea></label>' +
      '<div class="copy-row">' + btn(tr('复制 JSON'), { action: 'copy-export', variant: 'ghost', iconName: 'copy' }) + '</div>',
    footer: btn(tr('关闭'), { action: 'close-sheet', variant: 'ghost' }) +
      btn(tr('保存文件'), { action: 'save-backup', variant: 'primary', iconName: 'download' })
  });
}

function backupPreview(current, next, recovering) {
  if (!next) return '';
  const counts = data => [
    [data.plans.length, tr('项计划')], [data.memos.length, tr('条备忘')],
    [data.courses.length, tr('门课程')], [data.decisions.length, tr('条 AI 建议')],
    [data.ledger.accounts.length, tr('个账户')], [data.ledger.entries.length, tr('笔账目')],
    [data.importantDays.length, tr('个重要日')], [data.objectives.goals.length, tr('个目标')],
    [data.objectives.goals.reduce((sum, goal) => sum + goal.children.length, 0), tr('个小目标')],
    [data.objectives.efforts.length, tr('条投入')], [data.life.rewards.length, tr('个心愿')],
    [data.life.entries.length, tr('条积分流水')], [data.life.routines.length, tr('张日常清单')],
    [data.life.steps.length, tr('个小步')], [data.life.completions.length, tr('条完成记录')]
  ];
  const before = counts(current);
  const rows = counts(next).map(([n, unit], i) => {
    const old = before[i][0];
    if (i >= 2 && !old && !n) return '';
    const label = n + ' ' + unit;
    return '<li' + (old && !n && !recovering ? ' class="removed"' : '') + '>' +
      '<span>' + (recovering ? tr('未知') : old) + '</span><span aria-hidden="true">→</span><b>' + label + '</b></li>';
  }).join('');
  return '<section class="import-preview" aria-live="polite">' +
    '<h3>' + tr('检查通过 · 将替换本机内容') + '</h3><p>' + tr('当前数量 → 备份数量') + '</p><ul>' + rows + '</ul>' +
    '<p>' + tr('同数量的记录也会替换。') + (next.term ? tr('包含学期和作息。') : current.term ? tr('本机学期将被清空。') : '') +
    tr('保留本机的语言、主题、提醒设置、课表开关和 AI 连接设置。') + '</p></section>';
}

export function renderImportSheet(ctx) {
  const ui = ctx.ui;
  const preview = ui.sheet?.importPreview;
  const reading = !!ui.sheet?.importReading;
  const recovering = !!ctx.status?.persistenceBlocked;
  const confirmed = !!ui.sheet?.recoveryConfirmed;
  const recovery = recovering ? '<div class="conflict-hint show">' + tr('原始本地数据无法读取。恢复会覆盖不可读原文，无法撤回原文；请先复制保存。') + '</div>' +
    '<div class="copy-row">' + btn(tr('复制原始数据'), { action: 'copy-raw', variant: 'ghost', iconName: 'copy' }) + '</div>' +
    '<label class="toggle-row"><input type="checkbox" id="confirm-recover-import"' + (confirmed ? ' checked' : '') + '><span>' + tr('我已保存原始数据，或接受不可读原文被覆盖且无法撤回') + '</span></label>' : '';
  const error = ui.sheet?.error ? '<div class="form-error show">' + esc(ui.sheet.error) + '</div>' : '<div class="form-error"></div>';
  const previewHtml = backupPreview(ctx.state, preview, recovering);
  return sheet({
    title: recovering ? tr('从备份恢复') : tr('导入备份'), sub: tr('本机校验 · JSON'),
    body: '<p class="confirm-copy">' + tr('选择文件会自动检查。也可以粘贴 JSON 后手动检查。确认前不会改动本机数据。') + '</p>' + error +
      recovery + '<label class="field"><span class="field-label">' + tr('选择备份文件') + ' <span class="hint">' + tr('JSON · 最多 5 MB') + '</span></span><input class="input" id="backup-file" type="file" accept=".json,application/json,text/plain"></label>' +
      '<p class="form-hint" role="status" data-backup-status>' + (reading ? tr('正在读取文件…') : (ui.sheet?.importFileName ? tr('已读取文件：') + esc(ui.sheet.importFileName) + tr('。如需更换，请重新选择。') : tr('也可以直接粘贴 JSON'))) + '</p>' +
      previewHtml +
      '<textarea class="textarea sheet-textarea" id="import-json" aria-label="' + tr('备份 JSON') + '" placeholder="' + tr('粘贴备份 JSON…') + '"' + (reading ? ' disabled' : '') + '>' + esc(ui.sheet?.importText || '') + '</textarea>' +
      '<div class="copy-row">' + btn(tr('检查 JSON'), { action: 'check-import', variant: 'ghost', disabled: reading }) + '</div>',
    footer: btn(tr('取消'), { action: 'close-sheet', variant: 'ghost' }) +
      '<button type="button" class="btn btn-primary" data-action="confirm-import"' + (preview && !reading && (!recovering || confirmed) ? '' : ' disabled') + '>' + (recovering ? tr('恢复并覆盖不可读数据') : tr('确认导入')) + '</button>'
  });
}

export function renderClearSheet(ctx) {
  const error = ctx.ui.sheet?.error ? '<div class="form-error show">' + esc(ctx.ui.sheet.error) + '</div>' : '';
  return sheet({
    title: tr('清空计划与备忘？'), sub: tr('DANGER / 可撤销一次'),
    body: error + '<p class="confirm-copy">' + tr('将移除全部计划、备忘和 AI 建议历史。保留草稿、目标、账本和设置。下次修改前，可在提示中撤回一次。') + '</p>',
    footer: btn(tr('取消'), { action: 'close-sheet', variant: 'ghost' }) +
      '<button type="button" class="btn btn-danger" data-action="confirm-clear">' + tr('清空内容') + '</button>'
  });
}
