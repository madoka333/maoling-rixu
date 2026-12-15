import { tr } from '../i18n/index.js';
import { draftNotice } from '../ui/draft-notice.js';
import { searchMemos } from '../index.js';
import { listLimit, moreRows } from '../ui/list-window.js';
import { icon } from '../ui/icons.js';
import { pageHead, empty, btn, esc, sheet } from '../ui/components.js';
import { timeAgo, shortDateTime } from '../ui/format.js';

export function renderMemos(ctx) {
  const { state, ui, now } = ctx;
  const query = ui.memoQuery || '';
  const all = state.memos;
  const pinned = all.filter(m => m.pinned).length;
  const header = pageHead({
    title: tr('随手记'),
    lede: all.length ? tr('{0} 条备忘 · {1} 条置顶', all.length, pinned) : tr('记下一个想法，重要的内容可以置顶。'),
    actions: btn(tr('新建'), { action: 'new-memo', variant: 'primary', size: 'sm', iconName: 'plus' })
  });
  const search = '<div class="memo-search">' + icon('search', 17, 'search-icon') +
    '<input class="input" id="memo-search" type="search" data-live-search placeholder="' + tr('搜索备忘…') + '" value="' + esc(query) + '" aria-label="' + tr('搜索备忘') + '"></div>';

  return '<div class="page-enter">' + header + search + '<div id="memo-results">' + renderMemoResults(ctx) + '</div></div>';
}

export function renderMemoResults(ctx) {
  const { state, ui, now } = ctx;
  const query = ui.memoQuery || '';
  const all = state.memos;
  const matches = searchMemos(all, query);
  const pinned = all.filter(m => m.pinned).length;
  const q = query.trim().toLocaleLowerCase();
  const limit = listLimit(ui, 'memos');
  let body;
  if (!all.length) {
    body = empty({
      iconName: 'memos', title: tr('还没有备忘'),
      body: tr('一句提醒、一个想法、一条还没想清楚的事，都可以先放进来。'),
      action: btn(tr('写第一条备忘'), { action: 'new-memo', variant: 'primary', iconName: 'plus' })
    });
  } else {
    body = '<div class="section-head"><h2 data-memo-heading>' + (q ? tr('搜索结果') : tr('全部备忘')) + '</h2>' +
      '<span class="sub" data-memo-count>' + matches.length + ' ' + tr('条') + '</span>' +
      '<span class="memo-count">' + (pinned ? tr('{0} 条置顶', pinned) : '') + '</span></div>' +
      '<div class="memo-list" id="memo-list">' + matches.slice(0, limit).map(m =>
        '<div class="memo-card' + (m.pinned ? ' pinned' : '') + '">' +
        '<button type="button" class="memo-main" data-action="open-memo" data-id="' + esc(m.id) + '">' +
        '<div class="memo-body">' + esc(m.body) + '</div>' +
        '<div class="memo-meta"><span>' + shortDateTime(m.updatedAt) + '</span><span>·</span><span>' + timeAgo(m.updatedAt, +now) + '</span>' +
        (m.pinned ? '<span class="chip" style="min-height:18px;padding:0 5px">' + tr('置顶') + '</span>' : '') +
        '</div></button>' +
        '<button type="button" class="memo-pin' + (m.pinned ? ' active' : '') + '" data-action="toggle-memo-pin" data-id="' + esc(m.id) + '" aria-label="' + (m.pinned ? tr('取消置顶') : tr('置顶备忘')) + '">' +
        icon('pin', 17) + '</button></div>'
      ).join('') + '</div>' + moreRows(matches.length, limit, 'memos') +
      '<div id="memo-filter-empty"' + (matches.length ? ' hidden' : '') + '>' + empty({
        iconName: 'search', title: tr('没有找到匹配的备忘'), body: tr('换个词试试，或者清空搜索。'),
        action: btn(tr('清空搜索'), { action: 'clear-memo-search', size: 'sm' })
      }) + '</div>';
  }

  return body;
}

export function renderMemoSheet(ctx) {
  const { ui } = ctx;
  const memo = ui.sheet?.memo || null;
  const mode = memo ? 'edit' : 'create';
  const values = memo || ui.sheet?.draft || {};
  const error = ui.sheet?.error ? '<div class="form-error show" data-form-error>' + esc(ui.sheet.error) + '</div>' : '<div class="form-error" data-form-error></div>';
  const body = '<form id="memo-form" class="form-stack sheet-form" data-form="memo" novalidate data-mode="' + mode + '" data-id="' + esc(memo?.id || '') + '">' +
    error + (mode === 'create' ? draftNotice(ui, 'memo') : '') +
    '<label class="field"><span class="field-label">' + tr('备忘') + ' <span class="hint" data-char-count>' + (values.body?.length || 0) + '/2000</span></span>' +
    '<textarea class="textarea" id="memo-body" name="body" maxlength="2000" autofocus placeholder="' + tr('写给未来的自己。') + '">' + esc(values.body || '') + '</textarea></label>' +
    '<label class="toggle-row"><input type="checkbox" name="pinned"' + (values.pinned ? ' checked' : '') + '><span>' + tr('置顶到今日页') + '</span></label>' +
    '</form>';
  const footer = (memo ? '<button type="button" class="btn btn-danger" data-action="delete-memo" data-id="' + esc(memo.id) + '">' + tr('删除') + '</button>' : '') +
    '<button type="submit" form="memo-form" class="btn btn-primary">' + (memo ? tr('保存备忘') : tr('记下备忘')) + '</button>';
  return sheet({
    title: memo ? tr('编辑备忘') : tr('新建备忘'),
    sub: memo ? tr('MEMO / 编辑') : tr('MEMO / 新记录'),
    body, footer
  });
}
