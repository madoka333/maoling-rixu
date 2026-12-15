import { tr } from '../i18n/index.js';
import { withinBackupLimit } from '../core/backup-size.js';
import { localDate } from '../core/date.js';

let sequence = 0;
export function saveBackup(json, { legacy = false, host = globalThis, now = new Date() } = {}) {
  if (!withinBackupLimit(json)) throw Error(tr('备份超过 5 MB 或格式无效'));
  const clock = [now.getHours(), now.getMinutes(), now.getSeconds()].map(x => String(x).padStart(2, '0')).join('');
  const name = 'MaolingRixu-' + (legacy ? 'previous' : 'mobile') + '-' + localDate(now) + '-' + clock + '.json';
  const native = host.RixuNative;
  if (native?.saveBackup) {
    const bridge = host.RixuBridge ??= {};
    if (bridge.resolveBackup) throw Error(tr('请先完成上次保存'));
    const id = 'save_' + Date.now() + '_' + (++sequence);
    return new Promise((resolve, reject) => {
      bridge.resolveBackup = (resultId, result) => {
        if (resultId !== id) return;
        delete bridge.resolveBackup;
        if (result === 'saved' || result === 'cancelled') resolve(result);
        else reject(Error(result === 'busy' ? tr('请先完成上次保存') : tr('文件保存失败，请换一个位置重试')));
      };
      try { native.saveBackup(id, name, json); }
      catch { bridge.resolveBackup(id, 'error'); }
    });
  }
  if (host.location?.protocol === 'file:') throw Error(tr('文件保存不可用，请使用复制 JSON'));
  const url = host.URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
  const link = host.document.createElement('a');
  link.href = url;
  link.download = name;
  try { host.document.body.appendChild(link); link.click(); }
  finally {
    link.remove();
    host.setTimeout(() => host.URL.revokeObjectURL(url), 60_000);
  }
  return Promise.resolve('download');
}
