import test from 'node:test';
import assert from 'node:assert/strict';
import { readBackupFile, BACKUP_FILE_LIMIT } from '../../web/src/ui/backup-file.js';
import { emptyState, parseBackup } from '../../web/src/core/storage.js';

test('backup file supports UTF-8 BOM and the same validated backup format as pasted text', async () => {
  const state = emptyState();
  const json = '\uFEFF' + JSON.stringify(state);
  const text = await readBackupFile({ size: Buffer.byteLength(json), text: async () => json });
  assert.equal(text, JSON.stringify(state));
  assert.deepEqual(parseBackup(text), state);
});

test('oversized file is rejected before reading and malformed content cannot validate', async () => {
  let read = false;
  await assert.rejects(readBackupFile({ size: BACKUP_FILE_LIMIT + 1, text: async () => { read = true; return ''; } }), /5 MB/);
  assert.equal(read, false);
  const text = await readBackupFile({ size: 12, text: async () => '{not json}' });
  assert.throws(() => parseBackup(text), /有效 JSON/);
});

test('file read failure is actionable; a broken reader cannot bypass the content bound', async () => {
  await assert.rejects(readBackupFile({ size: 1, text: async () => { throw new Error('provider gone'); } }), /重新选择/);
  await assert.rejects(readBackupFile({ size: 1, text: async () => 'x'.repeat(BACKUP_FILE_LIMIT + 1) }), /5 MB/);
});
