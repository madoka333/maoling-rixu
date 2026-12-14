export const BACKUP_FILE_LIMIT = 5_000_000;

export function withinBackupLimit(json) {
  return typeof json === 'string' && json.length <= BACKUP_FILE_LIMIT
    && new TextEncoder().encode(json).byteLength <= BACKUP_FILE_LIMIT;
}
