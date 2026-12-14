export const BACKUP_FILE_LIMIT = 5_000_000;

export async function readBackupFile(file) {
  if (!file || !Number.isFinite(file.size) || file.size > BACKUP_FILE_LIMIT) {
    throw new Error('备份文件不能超过 5 MB');
  }
  let text;
  try { text = await file.text(); }
  catch { throw new Error('无法读取备份文件，请重新选择或粘贴 JSON'); }
  if (typeof text !== 'string' || text.length > BACKUP_FILE_LIMIT) {
    throw new Error('备份超过 5 MB 或格式无效');
  }
  return text.replace(/^\uFEFF/, '');
}
