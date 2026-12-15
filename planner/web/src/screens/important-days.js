import { tr } from '../i18n/index.js';
import { importantDayCountdown, validateImportantDays } from '../domain/important-days.js';
import { localDate } from '../core/date.js';
import { pageHead, panel, empty, btn, esc, sheet, field } from '../ui/components.js';

/** Host actions: new-important-day; edit/delete-important-day {data-id}; close-sheet.
 * Host form: data-form="important-day", data-mode=create|edit, data-id.
 * FormData fields: title, date, note, repeat(none|yearly), leapDayRule(feb28|mar1|skip).
 * ctx.ui.sheet = { importantDay?, draft?, error? }; submit via createImportantDays.
 */
export function renderImportantDays(ctx) {
  const days = validateImportantDays(ctx.state.importantDays ?? []);
  const rows = days.map(day => ({ day, countdown: importantDayCountdown(day, ctx.now ?? new Date()) }));
  rows.sort((a, b) => (a.countdown.days === null ? Infinity : Math.abs(a.countdown.days))
    - (b.countdown.days === null ? Infinity : Math.abs(b.countdown.days)) || a.day.date.localeCompare(b.day.date));
  const action = btn(tr('新建重要日期'), { action: 'new-important-day', variant: 'primary', iconName: 'plus' });
  const body = rows.length ? rows.map(({ day, countdown }) => panel({
    title: esc(day.title), sub: esc(countdown.label),
    action: btn(tr('编辑'), { action: 'edit-important-day', id: day.id, size: 'sm' }),
    body: '<p>' + esc(countdown.date || day.date) + (day.repeat === 'yearly' ? ' ' + tr('· 每年重复') : '') + '</p>' +
      (day.note ? '<p class="sub">' + esc(day.note) + '</p>' : '')
  })).join('') : empty({ iconName: 'today', title: tr('还没有重要日期'), body: tr('记住纪念日，也为期待的日子倒数。'), action });
  return '<div class="page-enter">' + pageHead({ title: tr('把重要的日子，放在心上。'),
    lede: tr('按本地日历计算天数。过去的日期会显示已经过了多久。'), actions: action }) + body + '</div>';
}

export function renderImportantDaySheet(ctx) {
  const state = ctx.ui?.sheet ?? {}, day = state.importantDay ?? null;
  const values = day ?? state.draft ?? {}, mode = day ? 'edit' : 'create';
  const options = (items, selected) => items.map(([value, label]) => '<option value="' + value + '"' +
    (selected === value ? ' selected' : '') + '>' + label + '</option>').join('');
  const body = '<form id="important-day-form" class="form-stack sheet-form" data-form="important-day" data-mode="' + mode +
    '" data-id="' + esc(day?.id || '') + '" novalidate>' +
    '<div class="form-error' + (state.error ? ' show' : '') + '" data-form-error role="alert">' + esc(state.error || '') + '</div>' +
    field({ label: tr('标题'), name: 'title', value: values.title ?? '', required: true, extra: 'maxlength="80" autofocus' }) +
    field({ label: tr('日期'), name: 'date', type: 'date', value: values.date ?? localDate(new Date(ctx.now ?? Date.now())), required: true }) +
    '<label class="field"><span class="field-label">' + tr('重复') + '</span><select class="input" name="repeat">' +
    options([['none', tr('不重复')], ['yearly', tr('每年重复')]], values.repeat ?? 'none') + '</select></label>' +
    '<label class="field"><span class="field-label">' + tr('2 月 29 日遇到平年') + '</span><select class="input" name="leapDayRule">' +
    options([['feb28', tr('按 2 月 28 日')], ['mar1', tr('按 3 月 1 日')], ['skip', tr('仅闰年出现')]], values.leapDayRule ?? 'feb28') +
    '</select><span class="hint">' + tr('仅对每年重复的 2 月 29 日生效。') + '</span></label>' +
    '<label class="field"><span class="field-label">' + tr('备注') + '</span><textarea class="textarea" name="note" maxlength="1000">' +
    esc(values.note ?? '') + '</textarea></label></form>';
  const footer = (day ? btn(tr('删除'), { action: 'delete-important-day', id: day.id, variant: 'danger' }) : '') +
    '<button type="submit" form="important-day-form" class="btn btn-primary">' + tr('保存重要日期') + '</button>';
  return sheet({ title: day ? tr('编辑重要日期') : tr('新建重要日期'), sub: 'IMPORTANT DAYS', body, footer });
}
