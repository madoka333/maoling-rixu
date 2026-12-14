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
    title: '随手记下，回头再看。',
    lede: all.length ? all.length + ' 条备忘 · ' + pinned + ' 条置顶。写给未来的自己，也让 AI 多一个判断依据。' : '猫铃日序还空着。记一条，别让它只留在脑子里。',
    actions: btn('新建', { action: 'new-memo', variant: 'primary', size: 'sm', iconName: 'plus' })
  });
  const search = '<div class="memo-search">' + icon('search', 17, 'search-icon') +
    '<input class="input" id="memo-search" type="search" data-live-search placeholder="搜索备忘…" value="' + esc(query) + '" aria-label="搜索备忘"></div>';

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
      iconName: 'memos', title: '还没有备忘',
      body: '一句提醒、一个想法、一条还没想清楚的事，都可以先放进来。',
      action: btn('写第一条备忘', { action: 'new-memo', variant: 'primary', iconName: 'plus' })
    });
  } else {
    body = '<div class="section-head"><h2 data-memo-heading>' + (q ? '搜索结果' : '全部备忘') + '</h2>' +
      '<span class="sub" data-memo-count>' + matches.length + ' 条</span>' +
      '<span class="memo-count">' + (pinned ? pinned + ' 条置顶' : '') + '</span></div>' +
      '<div class="memo-list" id="memo-list">' + matches.slice(0, limit).map(m =>
        '<div class="memo-card' + (m.pinned ? ' pinned' : '') + '">' +
        '<button type="button" class="memo-main" data-action="open-memo" data-id="' + esc(m.id) + '">' +
        '<div class="memo-body">' + esc(m.body) + '</div>' +
        '<div class="memo-meta"><span>' + shortDateTime(m.updatedAt) + '</span><span>·</span><span>' + timeAgo(m.updatedAt, +now) + '</span>' +
        (m.pinned ? '<span class="chip" style="min-height:18px;padding:0 5px">置顶</span>' : '') +
        '</div></button>' +
        '<button type="button" class="memo-pin' + (m.pinned ? ' active' : '') + '" data-action="toggle-memo-pin" data-id="' + esc(m.id) + '" aria-label="' + (m.pinned ? '取消置顶' : '置顶备忘') + '">' +
        icon('pin', 17) + '</button></div>'
      ).join('') + '</div>' + moreRows(matches.length, limit, 'memos') +
      '<div id="memo-filter-empty"' + (matches.length ? ' hidden' : '') + '>' + empty({
        iconName: 'search', title: '没有找到匹配的备忘', body: '换个词试试，或者清空搜索。',
        action: btn('清空搜索', { action: 'clear-memo-search', size: 'sm' })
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
    '<label class="field"><span class="field-label">备忘 <span class="hint" data-char-count>' + (values.body?.length || 0) + '/2000</span></span>' +
    '<textarea class="textarea" id="memo-body" name="body" maxlength="2000" autofocus placeholder="写给未来的自己。">' + esc(values.body || '') + '</textarea></label>' +
    '<label class="toggle-row"><input type="checkbox" name="pinned"' + (values.pinned ? ' checked' : '') + '><span>置顶到今日页</span></label>' +
    '</form>';
  const footer = (memo ? '<button type="button" class="btn btn-danger" data-action="delete-memo" data-id="' + esc(memo.id) + '">删除</button>' : '') +
    '<button type="submit" form="memo-form" class="btn btn-primary">' + (memo ? '保存备忘' : '记下备忘') + '</button>';
  return sheet({
    title: memo ? '编辑备忘' : '新建备忘',
    sub: memo ? 'MEMO / 编辑' : 'MEMO / 新记录',
    body, footer
  });
}
