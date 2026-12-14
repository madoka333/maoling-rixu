import { btn } from './components.js';

// Keep initial DOM work bounded even when a backup contains thousands of rows.
export const LIST_BATCH = 50;
export function listLimit(ui, key) {
  return ui.listLimits?.[key] || LIST_BATCH;
}
export function moreRows(total, limit, key) {
  return total > limit
    ? btn('再显示 ' + Math.min(LIST_BATCH, total - limit) + ' 条（余 ' + (total - limit) + ' 条）', {
      action: 'more-rows', size: 'sm', block: true, extra: 'data-value="' + key + '"'
    }) : '';
}
