import { saveBackup } from '../../web/src/ui/save-backup.js';
import { encodeBackup, exportBackup } from '../../web/src/core/storage.js';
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

test('the UTF-8 byte limit applies equally to paste, file and export without truncating', async () => {
  const wide = '猫'.repeat(1_666_667);
  assert.throws(() => parseBackup(wide), /5 MB/);
  await assert.rejects(readBackupFile({ size: 1, text: async () => wide }), /5 MB/);
  assert.throws(() => encodeBackup({ wide }), /5 MB/);
  const nearLimit = { rows: Array(10000).fill('z'.repeat(492)) };
  const compact = encodeBackup(nearLimit);
  assert.ok(Buffer.byteLength(compact) <= BACKUP_FILE_LIMIT);
  assert.deepEqual(JSON.parse(compact), nearLimit);
  assert.throws(() => parseBackup(JSON.stringify({ ...emptyState(), platform: 'maoling-rixu/windows' })), /Windows/);
  await assert.rejects(readBackupFile({ size: 2, arrayBuffer: async () => new Uint8Array([255, 255]) }), /重新选择/);
});

test('native saving waits for a matching result, handles cancellation and reports provider failures', async () => {
  let pending;
  const host = { RixuNative: { saveBackup(id, name, json) { pending = { id, name, json }; } } };
  const payload = exportBackup(emptyState());
  const request = () => saveBackup(payload, { host, now: new Date(2026, 3, 8, 6, 3, 2) });
  const first = request();
  assert.equal(pending.name, 'MaolingRixu-mobile-2026-04-08-060302.json');
  assert.equal(pending.json, payload);
  host.RixuBridge.resolveBackup('stale', 'saved');
  assert.throws(request, /先完成/);
  host.RixuBridge.resolveBackup(pending.id, 'cancelled');
  assert.equal(await first, 'cancelled');
  const second = request();
  host.RixuBridge.resolveBackup(pending.id, 'error');
  await assert.rejects(second, /保存失败/);
  const third = request();
  host.RixuBridge.resolveBackup(pending.id, 'saved');
  assert.equal(await third, 'saved');
  assert.equal(host.RixuBridge.resolveBackup, undefined);
});
