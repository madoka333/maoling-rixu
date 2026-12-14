import { BACKUP_FILE_LIMIT, withinBackupLimit } from '../core/backup-size.js';
export { BACKUP_FILE_LIMIT };

export async function readBackupFile(file) {
  if (!file || !Number.isFinite(file.size) || file.size > BACKUP_FILE_LIMIT) {
    throw new Error('备份文件不能超过 5 MB');
  }
  let text;
  try {
    text = typeof file.arrayBuffer === 'function'
      ? new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      : await file.text();
  }
  catch { throw new Error('无法读取备份文件，请重新选择或粘贴 JSON'); }
  if (!withinBackupLimit(text)) {
    throw new Error('备份超过 5 MB 或格式无效');
  }
  return text.replace(/^\uFEFF/, '');
}
