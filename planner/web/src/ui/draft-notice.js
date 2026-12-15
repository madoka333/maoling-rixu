import { tr } from '../i18n/index.js';
import { esc } from './components.js';

export function draftNotice(ui, kind) {
  const message = ui.sheet?.draftStatus || (ui.sheet?.draft
    ? (kind === 'plan' ? tr('已恢复本机草稿，提交前请核对日期和时间。') : tr('已恢复本机草稿。'))
    : tr('输入后自动暂存本机草稿，关闭后可继续。'));
  return '<div class="draft-notice"><p class="form-hint" role="status" data-new-draft-status>' + esc(message) + '</p>' +
    '<button type="button" class="btn btn-quiet btn-sm" data-action="clear-new-draft">' + tr('清空草稿') + '</button></div>';
}
