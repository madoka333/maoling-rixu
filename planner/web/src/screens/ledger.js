import { tr } from '../i18n/index.js';
import { renderDestination } from '../ui/ai-destination.js';
import { localDate } from '../core/date.js';
import { LEDGER_CURRENCIES, LEDGER_CATEGORIES, ledgerMonth, ledgerBalances, previewLedgerBatch, validateLedger } from '../domain/ledger.js';
import { btn, esc, field, pageHead, panel, empty, sheet, banner } from '../ui/components.js';

export const LEDGER_PAGE_SIZE = 40;
export function ledgerLimit(ui) {
  return Number.isInteger(ui.ledgerLimit) ? Math.max(LEDGER_PAGE_SIZE, ui.ledgerLimit) : LEDGER_PAGE_SIZE;
}

const typeOptions = () => [['expense', tr('支出')], ['income', tr('收入')], ['transfer', tr('转账')]];
function amount(value) {
  if (!Number.isSafeInteger(value)) return '';
  const abs = Math.abs(value);
  return (value < 0 ? '-' : '') + Math.floor(abs / 100) + '.' + String(abs % 100).padStart(2, '0');
}
function money(value, currency) { return esc(currency + ' ' + amount(value)); }
function select(label, name, options, active, { blank = false, hint = '' } = {}) {
  return '<label class="field"><span class="field-label">' + esc(label) + (hint ? '<span class="hint">' + esc(hint) + '</span>' : '') + '</span>' +
    '<select class="input" name="' + esc(name) + '">' + (blank ? '<option value="">' + tr('请选择') + '</option>' : '') +
    options.map(([value, text]) => '<option value="' + esc(value) + '"' + (value === active ? ' selected' : '') + '>' + esc(text) + '</option>').join('') + '</select></label>';
}
function hidden(name, value) { return '<input type="hidden" name="' + esc(name) + '" value="' + esc(value || '') + '">'; }
function formError(error) {
  return '<div class="form-error' + (error ? ' show' : '') + '" data-form-error role="alert">' + esc(error || '') + '</div>';
}
function submit(label, form, disabled = false) {
  return btn(label, { type: 'submit', variant: 'primary', extra: 'form="' + form + '"', disabled });
}
function entryFields(values, accounts, prefix = '') {
  const name = key => prefix + key;
  const opts = accounts.map(a => [a.id, a.name + ' · ' + a.currency]);
  return hidden(name('sourceKey'), values.sourceKey) +
    select(tr('收支类型'), name('type'), typeOptions(), values.type || '', { blank: true }) +
    field({ label: tr('标题'), name: name('title'), value: values.title || '', required: true, extra: 'maxlength="80"', placeholder: tr('这笔钱花在了哪里') }) +
    '<div class="course-term-grid">' + field({ label: tr('金额'), name: name('amount'), value: values.amount ?? amount(values.amountCents), inputMode: 'decimal', required: true, hint: tr('主币单位，最多两位小数'), extra: 'maxlength="16"' }) +
    select(tr('货币'), name('currency'), LEDGER_CURRENCIES.map(c => [c, c]), values.currency || '', { blank: true }) + '</div>' +
    '<div class="course-term-grid">' + field({ label: tr('日期'), name: name('date'), value: values.date || '', type: 'date', required: true }) +
    field({ label: tr('时间'), name: name('time'), value: values.time || '', type: 'time', required: true, extra: 'step="1"' }) + '</div>' +
    select(tr('账户 / 转出账户'), name('accountId'), opts, values.accountId || '', { blank: true }) +
    select(tr('转入账户'), name('toAccountId'), opts, values.toAccountId || '', { blank: true, hint: tr('仅转账填写，须为同币种不同账户') }) +
    field({ label: tr('分类'), name: name('category'), value: values.category || '', extra: 'maxlength="40" list="ledger-categories"', hint: tr('可从建议选择，也可自定义；转账自动归类') }) +
    field({ label: tr('备注'), name: name('note'), value: values.note || '', extra: 'maxlength="1000"' });
}
function categoryOptions(ledger) {
  const categories = [...new Set([...LEDGER_CATEGORIES.map(key => tr(key)), ...ledger.entries.map(e => e.category)])];
  return '<datalist id="ledger-categories">' + categories.map(c => '<option value="' + esc(c) + '"></option>').join('') + '</datalist>';
}
export function renderLedger(ctx) {
  const { state, ui } = ctx, now = ctx.now || new Date();
  const ledger = validateLedger(state.ledger), month = ui.ledgerMonth || localDate(now).slice(0, 7);
  const { entries, totals } = ledgerMonth(ledger, month);
  const accountNames = new Map(ledger.accounts.map(a => [a.id, a.name]));
  const limit = ledgerLimit(ui), remaining = entries.length - limit;
  const header = pageHead({ eyebrow: tr('LEDGER / 收支有迹'), title: tr('把每一笔，记清楚。'),
    lede: tr('按月回看收支，账户之间的转账单独记录。'),
    actions: btn(tr('账户'), { action: 'ledger-accounts', size: 'sm' }) + btn(tr('截图识别'), { action: 'ledger-import', size: 'sm' }) +
      btn(tr('记一笔'), { action: 'ledger-new-entry', variant: 'primary', size: 'sm', iconName: 'plus' }) });
  const monthForm = '<form class="settings-actions" data-form="ledger-month">' + field({ label: tr('查看月份'), name: 'month', type: 'month', value: month, required: true }) + btn(tr('查看'), { type: 'submit', variant: 'ghost' }) + '</form>';
  const summary = totals.length ? totals.map(row => '<p class="confirm-copy"><b>' + esc(row.currency) + '</b> ' + tr('· 收入') + ' ' + money(row.incomeCents, row.currency) +
    ' ' + tr('· 支出') + ' ' + money(row.expenseCents, row.currency) + ' ' + tr('· 结余') + ' ' + money(row.netCents, row.currency) + '</p>').join('') : '<p class="confirm-copy">' + tr('本月暂无收支。转账不计入收入和支出。') + '</p>';
  const rows = entries.length ? '<div class="memo-list">' + entries.slice(0, limit).map(e => '<div class="memo-card"><button type="button" class="memo-main" data-action="ledger-edit-entry" data-id="' + esc(e.id) + '">' +
    '<div class="memo-body">' + esc(e.title) + '</div><div class="memo-meta"><span>' + esc(e.date + ' ' + e.time) + '</span><span>' + esc(e.category) + '</span>' +
    '<span>' + esc(accountNames.get(e.accountId)) + (e.type === 'transfer' ? ' → ' + esc(accountNames.get(e.toAccountId)) : '') + '</span></div>' +
    '<div class="mono">' + (e.type === 'income' ? '+' : e.type === 'expense' ? '−' : tr('转账') + ' ') + money(e.amountCents, e.currency) + '</div></button></div>').join('') + '</div>' +
    (remaining > 0 ? btn(tr('再看 {0} 笔', Math.min(LEDGER_PAGE_SIZE, remaining)), { action: 'ledger-more', variant: 'ghost' }) : '') : empty({ title: tr('这个月还没有流水'), body: tr('记下第一笔，或从支付截图生成待确认的草稿。'), action: btn(tr('记一笔'), { action: 'ledger-new-entry', variant: 'primary' }) });
  const noAccounts = !ledger.accounts.length ? banner({ title: tr('先添加一个账户'), body: tr('例如现金、银行卡或微信余额。每个账户使用一种货币。'), actions: btn(tr('添加账户'), { action: 'ledger-accounts', size: 'sm' }) }) : '';
  return '<div class="page-enter">' + header + noAccounts + monthForm + panel({ title: esc(month) + ' ' + tr('· 月度收支'), body: summary }) + panel({ title: tr('流水'), sub: entries.length + ' ' + tr('笔'), body: rows, flush: true }) + '</div>';
}
function accountsBody(ledger, current, draft) {
  const account = draft || current || { currency: 'CNY', openingBalanceCents: 0 };
  const balances = ledgerBalances(ledger);
  return '<p class="confirm-copy">' + tr('期初余额是开始记账时的余额；现有余额由期初余额与全部流水计算。有关联流水的账户不能删除或更换货币。') + '</p>' +
    (balances.length ? balances.map(a => '<div class="course-edit-row"><span class="course-edit-main"><b>' + esc(a.name) + '</b><span>' + money(a.balanceCents, a.currency) + '</span></span>' +
      btn(tr('编辑'), { action: 'ledger-edit-account', id: a.id, size: 'sm' }) + btn(tr('删除'), { action: 'ledger-delete-account', id: a.id, variant: 'danger', size: 'sm' }) + '</div>').join('') : '<p>' + tr('还没有账户，先在下方添加。') + '</p>') +
    btn(tr('添加新账户'), { action: 'ledger-new-account', variant: 'ghost', size: 'sm' }) +
    '<form id="ledger-account-form" class="form-stack sheet-form" data-form="ledger-account" novalidate>' + hidden('id', current?.id) +
    field({ label: current ? tr('编辑账户名称') : tr('新账户名称'), name: 'name', value: account.name || '', required: true, extra: 'maxlength="60"' }) +
    select(tr('货币'), 'currency', LEDGER_CURRENCIES.map(c => [c, c]), account.currency) +
    field({ label: tr('期初余额'), name: 'openingBalance', value: account.openingBalance ?? amount(account.openingBalanceCents), inputMode: 'decimal', hint: tr('可为负数，最多两位小数'), extra: 'maxlength="16"' }) + '</form>';
}
function importBody(ctx, ledger, ss) {
  const candidates = ss.candidates || [], images = ss.images || [];
  const configured = Boolean(ctx.state.settings?.apiBaseUrl && ctx.state.settings?.model);
  const selected = candidates.map((c, index) => ({ c, index })).filter(({ c }) => c.selected !== false);
  const preview = selected.length ? previewLedgerBatch(ledger, selected.map(({ c }) => c)) : { issues: [], duplicates: [] };
  const notices = new Map();
  preview.issues.forEach(issue => notices.set(selected[issue.index].index, issue.message));
  preview.duplicates.forEach(item => notices.set(selected[item.index].index, tr('疑似重复：已有流水或本批候选中存在同笔交易。请核对并取消勾选重复行。')));
  const imageList = images.length ? '<ul class="form-stack">' + images.map((image, index) => {
    const source = image.previewUrl || image.dataUrl || '';
    const safePreview = /^(?:blob:|data:image\/(?:jpeg|png|webp);base64,)/.test(source);
    return '<li><p>' + tr('图片') + ' ' + (index + 1) + ' · ' + esc(image.name || tr('支付截图')) + '</p>' +
      (safePreview ? '<img src="' + esc(source) + '" alt="' + tr('支付截图') + ' ' + (index + 1) + '" style="display:block;max-width:100%;max-height:180px;object-fit:contain" loading="lazy">' : '') +
      btn(tr('移除'), { action: 'ledger-remove-image', id: String(index), size: 'sm', disabled: ss.busy }) + '</li>';
  }).join('') + '</ul>' : '';
  const rows = candidates.map((candidate, index) => '<fieldset class="course-image-row"><legend>' + tr('候选') + ' ' + (index + 1) + ' ' + tr('· 图片') + ' ' + ((candidate.imageIndex ?? 0) + 1) + '</legend>' +
    '<label class="toggle-row"><input type="checkbox" name="candidates.' + index + '.selected"' + (candidate.selected !== false ? ' checked' : '') + '><span>' + tr('核对后导入这一笔') + '</span></label>' +
    (candidate.accountHint || candidate.toAccountHint ? '<p class="settings-note">' + tr('账户提示：') + esc(candidate.accountHint || tr('未识别')) + (candidate.toAccountHint ? ' → ' + esc(candidate.toAccountHint) : '') + tr('。请自行选择账户。') + '</p>' : '') +
    (notices.has(index) ? '<p class="form-error show">' + esc(notices.get(index)) + '</p>' : '') +
    entryFields(candidate, ledger.accounts, 'candidates.' + index + '.') + '</fieldset>').join('');
  return renderDestination(ctx.state.settings) +
    '<p class="confirm-copy">' + tr('选图和准备图片都在本机进行。点击「开始识别」会发送本批支付截图，最多 6 张。不会附带已有账本或账户列表。请先遮挡姓名、卡号和二维码。识别结果逐笔确认后才会记账。') + '</p>' +
    (!ledger.accounts.length ? '<p class="form-error show">' + tr('确认导入前请先添加账户。') + '</p>' : '') +
    '<form class="form-stack" data-form="ledger-images" novalidate><label class="field"><span class="field-label">' + tr('支付截图') + '</span><input class="input" type="file" name="images" multiple accept="image/jpeg,image/png,image/webp"' + (ss.busy ? ' disabled' : '') + '></label>' +
    btn(tr('准备所选图片'), { type: 'submit', variant: 'ghost', disabled: ss.busy }) + '</form>' + imageList +
    '<div class="settings-actions">' + btn(ss.busy ? tr('识别中…') : tr('开始识别'), { action: 'ledger-start-recognition', variant: 'primary', disabled: ss.busy || !images.length || !configured }) +
    (ss.busy ? btn(tr('取消识别'), { action: 'ledger-cancel-recognition', variant: 'ghost' }) : '') + '</div>' +
    (ss.warnings?.length ? banner({ title: tr('识别提示'), body: ss.warnings.map(w => '<p>' + esc(w) + '</p>').join('') }) : '') +
    (rows ? '<p class="settings-note">' + tr('每笔金额、日期、时间、货币、类型和账户都需要核对。分类可自定义，转账不计入收支。疑似重复行需取消勾选；所有勾选行一次保存，任一行失败则整批不入账。') + '</p>' +
      '<form id="ledger-batch-form" class="form-stack sheet-form" data-form="ledger-batch" novalidate>' + rows + '</form>' : '');
}
export function renderLedgerSheet(ctx) {
  const ss = ctx.ui.sheet || {}, ledger = validateLedger(ctx.state.ledger), mode = ss.mode || 'entry';
  const error = formError(ss.error);
  let body, footer, title;
  if (mode === 'accounts') {
    title = tr('管理账户');
    body = error + accountsBody(ledger, ss.account, ss.draft);
    footer = submit(ss.account ? tr('保存账户') : tr('添加账户'), 'ledger-account-form');
  } else if (mode === 'import') {
    title = tr('截图记账 · 先核对，再确认');
    body = error + importBody(ctx, ledger, ss) + categoryOptions(ledger);
    footer = ss.candidates?.length ? submit(tr('确认勾选的账目'), 'ledger-batch-form', ss.busy || !ledger.accounts.length) : '';
  } else {
    const now = ctx.now || new Date(), entry = ss.entry;
    const values = ss.draft || entry || { type: 'expense', currency: ledger.accounts[0]?.currency || 'CNY',
      accountId: ledger.accounts[0]?.id || '', date: localDate(now), time: now.toTimeString().slice(0, 8), category: tr('其他') };
    title = entry ? tr('编辑账目') : tr('记一笔');
    body = '<form id="ledger-entry-form" class="form-stack sheet-form" data-form="ledger-entry" novalidate>' + error + hidden('id', entry?.id) +
      entryFields(values, ledger.accounts) + '</form>' + categoryOptions(ledger);
    footer = (entry ? btn(tr('删除账目'), { action: 'ledger-delete-entry', id: entry.id, variant: 'danger' }) : '') + submit(entry ? tr('保存修改') : tr('保存账目'), 'ledger-entry-form', !ledger.accounts.length);
  }
  return sheet({ title, sub: tr('LEDGER / 本机记账'), body, footer });
}
