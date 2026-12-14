import { icon } from '../ui/icons.js';
import { pageHead, btn, chip, esc, sheet, field } from '../ui/components.js';
const licenses = typeof __THIRD_PARTY_LICENSES__ === 'undefined' ? [] : __THIRD_PARTY_LICENSES__;

function draftOf(ctx) {
  const stored = ctx.state.settings;
  return ctx.ui.settingsDraft || {
    apiBaseUrl: stored.apiBaseUrl, apiKey: '', model: stored.model, theme: stored.theme, clearKey: false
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
  const header = '<details class="panel"><summary>关于 · 离线第三方许可</summary><div class="panel-body">' + licenses.map(l => '<details><summary>' + esc(l.title) + '</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px">' + esc(l.text) + '</pre></details>').join('') + '</div></details>' + pageHead({
    eyebrow: 'SYSTEM / 设置',
    title: '偏好设置',
    lede: '管理外观、数据和可选的 AI 服务。备份不含 API Key。'
  });

  const aiBlock = '<section class="settings-block"><div class="settings-head"><h2>AI 服务</h2><p>OpenAI 兼容接口。地址不会自动补 /v1，请写完整前缀。</p></div>' +
    '<div class="settings-body"><form id="settings-form" class="form-stack" data-form="settings">' + error +
    '<label class="field"><span class="field-label">服务地址 <span class="hint">HTTPS</span></span>' +
    '<input class="input" name="apiBaseUrl" type="url" value="' + esc(draft.apiBaseUrl) + '" data-draft="apiBaseUrl" placeholder="https://api.deepseek.com 或 https://api.openai.com/v1" autocomplete="off" spellcheck="false"></label>' +
    '<div class="preset-row" aria-label="快速填入示例"><button type="button" class="choice" data-preset="deepseek">DeepSeek</button><button type="button" class="choice" data-preset="openai">OpenAI</button></div>' +
    '<label class="field"><span class="field-label">API Key <span class="hint">可留空</span></span>' +
    '<span class="key-row"><input class="input" id="api-key" name="apiKey" type="password" value="' + esc(draft.apiKey || '') + '" data-draft="apiKey" placeholder="' + (hasKey ? '仅原地址可沿用已保存的密钥' : 'sk-…') + '" autocomplete="off" spellcheck="false">' +
    '<button type="button" class="key-reveal" data-action="toggle-key" aria-label="显示或隐藏 Key">' + icon('eye', 17) + '</button></span></label>' +
    (hasKey ? '<div class="key-saved"><span>' + icon('shield', 12) + (draft.clearKey ? ' 保存后清除 Key' : onDevice ? ' 密钥已在本机加密' : ' 密钥保存在当前浏览器') + '</span><button type="button" class="clear-key" data-action="clear-key">清除 Key</button></div>' : '') +
    '<label class="field"><span class="field-label">模型 <span class="hint">必填</span></span><input class="input" name="model" type="text" value="' + esc(draft.model) + '" data-draft="model" placeholder="deepseek-chat" autocomplete="off" spellcheck="false"></label>' +
    '<p class="settings-note">' + (onDevice ? '密钥用 Android Keystore 加密。' : '浏览器以明文保存密钥，仅建议使用测试数据。') + '更改地址会解除原密钥绑定，请重新输入。自托管服务也须使用 HTTPS。测试连接只会发送一句测试文本，可能产生少量费用。</p>' +
    '</form>' +
    '<div class="test-result ' + (test?.tone || '') + (test ? ' show' : '') + '" data-test-result>' + (test ? esc(test.text) : '') + '</div>' +
    '<div class="settings-actions">' + btn('测试连接', { action: 'test-ai', variant: 'ghost', iconName: 'wifi' }) + btn('保存设置', { action: 'save-settings', variant: 'primary', iconName: 'check' }) + '</div>' +
    '</div></section>';

  const timetableBlock = '<section class="settings-block"><div class="settings-head"><h2>课表</h2><p>课表能力总开关。默认关闭；关闭会保留已有课程、学期和作息，不删除数据。</p></div>' +
    '<div class="settings-body">' + timetableError +
    '<label class="toggle-row"><input type="checkbox" id="timetable-enabled"' + (timetableOn ? ' checked' : '') + '><span>启用课表 <span class="hint">开启后显示课表，并将课程时间纳入 AI 规划和冲突检查。关闭会保留已有课程。</span></span></label>' +
    '<p class="settings-note">关闭后首页不显示课程、课表入口和空态引导；课程数据仍在备份中。重新开启可继续使用已有课程。切换会立即保存，保存失败则保持原状态。</p>' +
    (timetableOn ? '<div class="settings-actions">' + btn('管理课表', { action: 'open-courses', variant: 'ghost', iconName: 'calendar' }) + '</div>' : '') +
    '</div></section>';

  const reminderBlock = '<section class="settings-block"><div class="settings-head"><h2>计划提醒</h2><p>有排期的待办在开始前弹窗提醒，每日定量任务在 AI 排好时间后参与。</p></div><div class="settings-body">' +
    '<label class="toggle-row"><input id="reminder-enabled" type="checkbox"' + (state.settings.reminderEnabled ? ' checked' : '') + '><span>启用计划提醒</span></label>' +
    '<label class="field"><span class="field-label">提前分钟 <span class="hint">0–1440 分钟</span></span><input id="reminder-lead" class="input" type="number" min="0" max="1440" value="' + esc(state.settings.reminderLeadMin ?? 5) + '"></label>' +
    '<p class="settings-note">网页需要保持打开；Android 安装包在允许通知后可使用系统提醒。系统省电和通知设置可能延迟或阻止提醒。系统闹钟为非精确提醒，最多同步未来 30 天、256 条；打开应用会更新。</p>' +
    '<div class="settings-actions">' + btn('保存提醒', { action: 'save-reminders', variant: 'primary' }) + btn('测试弹窗', { action: 'test-reminder' }) + '</div></div></section>';

  const themeBlock = '<section class="settings-block"><div class="settings-head"><h2>外观</h2><p>系统、浅色或深色。切换会立即写入本机。</p></div>' +
    '<div class="settings-body"><div class="theme-row"><div class="segmented" role="tablist" aria-label="主题">' +
    [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(([key, label]) =>
      '<button type="button" role="tab" aria-selected="' + (draft.theme === key) + '" class="seg-btn' + (draft.theme === key ? ' active' : '') + '" data-action="set-theme" data-value="' + key + '">' + label + '</button>'
    ).join('') + '</div></div></div></section>';

  const dataBlock = '<section class="settings-block"><div class="settings-head"><h2>数据</h2><p>本机优先。导出不包含 API Key；导入不会接受别人文件里的 Key。</p></div>' +
    '<div class="settings-body"><div class="data-actions">' +
    btn('导出备份', { action: 'export-data', variant: 'ghost', iconName: 'download' }) +
    btn('导入备份', { action: 'import-data', variant: 'ghost', iconName: 'upload' }) +
    btn('导出升级前备份', { action: 'export-before-upgrade', variant: 'ghost' }) +
    '</div><div class="settings-actions">' + btn('清空计划与备忘', { action: 'clear-data', variant: 'danger', iconName: 'trash' }) + '</div>' +
    '<p class="settings-note">备份包含账本、重要日、计划、备忘、课表与裁决历史，不包含服务地址、模型、Key 和未提交草稿；导入会替换这些内容和学期设置，但保留本机课表开关。卸载 APK 或清除应用数据会删除全部内容；计划与备忘最多各 10000 条，课程最多 200 门，备份上限 5 MB。</p></div></section>';

  const about = '<section class="settings-block"><div class="settings-head"><h2>关于</h2><p>猫铃日序 · 本地优先的计划与备忘。</p></div>' +
    '<div class="settings-body">' +
    '<div class="about-row"><span class="k">版本</span><span class="v">' + esc(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'development') + (typeof __DEBUG_BUILD__ !== 'undefined' && __DEBUG_BUILD__ ? ' · 调试版' : '') + '</span></div>' +
    '<div class="about-row"><span class="k">存储</span><span class="v">本机保存 · 新建草稿单独暂存</span></div>' +
    '<div class="about-row"><span class="k">AI</span><span class="v">用户自行配置兼容服务，手动发起请求</span></div>' +
    '<div class="about-row"><span class="k">网络</span><span class="v">应用不设账号，不收集使用统计</span></div>' +
    '<div class="about-row"><span class="k">设计</span><span class="v">猫铃与记事本 · AI 辅助生成图标</span></div>' +
    '<div class="settings-version">RIXU · ' + esc(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'development') + '</div></div></section>';

  return '<div class="page-enter">' + header + '<div class="settings-stack">' + aiBlock + timetableBlock + reminderBlock + themeBlock + dataBlock + about + '</div></div>';
}

export function renderExportSheet(ctx) {
  let json;
  try { json = ctx.ui.sheet?.legacy ? ctx.app.settings.exportBeforeUpgrade() : ctx.app.settings.export(); }
  catch (e) { return sheet({ title: '无法导出', sub: 'BACKUP', body: '<p>' + esc(e.message) + '</p>', footer: btn('关闭', { action: 'close-sheet' }) }); }
  const tooLarge = json.length > 5_000_000;
  return sheet({
    title: ctx.ui.sheet?.legacy ? '升级前备份' : '导出备份', sub: 'BACKUP / JSON · 不包含 API Key',
    body: '<p class="confirm-copy">' + (ctx.ui.sheet?.legacy ? '这是本次数据格式升级前保存的旧版数据，不包含升级后的新增或修改。' : '这份 JSON 包含主目标、小目标、投入记录和当前与历史心愿、奖励流水、日常、小步目标和完成记录、账本、重要日、计划、备忘、课表与裁决历史。新数据格式不能导入旧版应用。') + '不包含 API Key。复制后请自己保存好。未提交草稿不在备份中。</p>' +
      (tooLarge ? '<div class="form-error show">备份超过 5 MB，复制会失败，也无法再导入。请先清理部分内容再导出。</div>' : '') +
      '<textarea class="textarea sheet-textarea" id="export-json" readonly>' + esc(json) + '</textarea>' +
      '<div class="copy-row">' + btn('复制 JSON', { action: 'copy-export', variant: 'primary', iconName: 'copy' }) + '</div>',
    footer: btn('关闭', { action: 'close-sheet', variant: 'ghost' })
  });
}

export function renderImportSheet(ctx) {
  const ui = ctx.ui;
  const preview = ui.sheet?.importPreview;
  const reading = !!ui.sheet?.importReading;
  const recovering = !!ctx.status?.persistenceBlocked;
  const confirmed = !!ui.sheet?.recoveryConfirmed;
  const recovery = recovering ? '<div class="conflict-hint show">原始本地数据无法读取。恢复会覆盖不可读原文，无法撤回原文；请先复制保存。</div>' +
    '<div class="copy-row">' + btn('复制原始数据', { action: 'copy-raw', variant: 'ghost', iconName: 'copy' }) + '</div>' +
    '<label class="toggle-row"><input type="checkbox" id="confirm-recover-import"' + (confirmed ? ' checked' : '') + '><span>我已保存原始数据，或接受不可读原文被覆盖且无法撤回</span></label>' : '';
  const error = ui.sheet?.error ? '<div class="form-error show">' + esc(ui.sheet.error) + '</div>' : '<div class="form-error"></div>';
  const previewHtml = preview
    ? '<div class="import-preview">检查通过：' + preview.plans.length + ' 项计划 · ' + preview.memos.length + ' 条备忘 · ' + preview.courses.length + ' 门课程 · ' + preview.decisions.length + ' 条裁决历史 · ' + preview.ledger.entries.length + ' 笔账目 · ' + (preview.importantDays?.length || 0) + ' 个重要日 · ' + preview.life.rewards.length + ' 个心愿 · ' + preview.life.routines.length + ' 张日常清单。将一并替换奖励和日常历史。AI 设置保持本机不变。</div>'
    : '';
  return sheet({
    title: recovering ? '从备份恢复' : '导入备份', sub: 'BACKUP / 需要先检查',
    body: '<p class="confirm-copy">选择之前保存的 JSON 文件，或把 JSON 粘进来。文件只在本机读取。猫铃日序会先校验版本、ID 和字段；确认后替换账本、重要日、计划、备忘、课表和学期设置；AI 服务地址、Key、模型、主题和课表开关保持本机不变。课程数据会恢复，但在本机开关关闭时处于休眠状态。</p>' + error +
      recovery + '<label class="field"><span class="field-label">选择备份文件 <span class="hint">JSON · 最多 5 MB</span></span><input class="input" id="backup-file" type="file" accept=".json,application/json,text/plain"></label>' +
      '<p class="form-hint" role="status" data-backup-status>' + (reading ? '正在读取文件…' : (ui.sheet?.importFileName ? '已读取文件：' + esc(ui.sheet.importFileName) + '。如需更换，请重新选择。' : '也可以直接粘贴 JSON')) + '</p>' +
      '<textarea class="textarea sheet-textarea" id="import-json" aria-label="备份 JSON" placeholder="粘贴备份 JSON…"' + (reading ? ' disabled' : '') + '>' + esc(ui.sheet?.importText || '') + '</textarea>' +
      previewHtml +
      '<div class="copy-row">' + btn('检查 JSON', { action: 'check-import', variant: 'ghost', disabled: reading }) + '</div>',
    footer: btn('取消', { action: 'close-sheet', variant: 'ghost' }) +
      '<button type="button" class="btn btn-primary" data-action="confirm-import"' + (preview && !reading && (!recovering || confirmed) ? '' : ' disabled') + '>' + (recovering ? '恢复并覆盖不可读数据' : '确认导入') + '</button>'
  });
}

export function renderClearSheet(ctx) {
  const error = ctx.ui.sheet?.error ? '<div class="form-error show">' + esc(ctx.ui.sheet.error) + '</div>' : '';
  return sheet({
    title: '清空计划与备忘？', sub: 'DANGER / 可撤销一次',
    body: error + '<p class="confirm-copy">会移除全部计划、备忘和裁决历史，但保留 AI 服务设置与 Key。清空后可以在提示里撤回一次；如果之后又改了任何数据，撤回会被拒绝。未提交草稿单独保留，可在新建窗口清空。</p>',
    footer: btn('取消', { action: 'close-sheet', variant: 'ghost' }) +
      '<button type="button" class="btn btn-danger" data-action="confirm-clear">清空内容</button>'
  });
}
