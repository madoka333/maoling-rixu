import { tr } from '../i18n/index.js';
import { protectSettings } from '../core/credentials.js';
import { assert } from '../core/errors.js';
import { settingsFields } from './validation.js';
import { parseBackup, exportBackup, backupContents, encodeBackup, STORAGE_KEY } from '../core/storage.js';
export function createSettings(store, host = globalThis) {
  function replaceContents(next) {
    const before = store.getState();
    store.update(s => Object.assign(s, next), { requirePersist: true });
    const revision = store.getStatus().revision;
    return () => {
      assert(store.getStatus().revision === revision, tr('数据已变化，无法覆盖式撤回'), 'UNDO_CONFLICT');
      store.update(s => Object.assign(s, before), { requirePersist: true });
    };
  }
  return {
    update(patch) {
      store.update(s => {
        const next = settingsFields({ ...s.settings, ...patch });
        if (next.apiBaseUrl !== s.settings.apiBaseUrl && patch.apiKey === undefined) next.apiKey = '';
        s.settings = protectSettings(next, host);
      }, { requirePersist: true });
    },
    setTimetableEnabled(enabled) {
      assert(typeof enabled === 'boolean', tr('课表开关无效'));
      store.update(s => { s.settings = settingsFields({ ...s.settings, timetableEnabled: enabled }); },
        { requirePersist: true });
    },
    export: () => exportBackup(store.getState()),
    exportBeforeUpgrade() {
      const raw = globalThis.localStorage?.getItem(STORAGE_KEY + '.before-v6') ?? globalThis.localStorage?.getItem(STORAGE_KEY + '.before-v5') ?? globalThis.localStorage?.getItem(STORAGE_KEY + '.before-v4') ?? globalThis.localStorage?.getItem(STORAGE_KEY + '.before-v3');
      assert(raw, tr('没有保存的升级前数据；新安装不会生成旧版备份'));
      const old = JSON.parse(raw); assert([1, 2, 3, 4, 5].includes(old.schemaVersion), tr('升级前备份版本无效'));
      return encodeBackup(backupContents(old));
    },
    validateImport: parseBackup,
    import(json, { replaceUnreadable = false } = {}) {
      const next = parseBackup(json);
      // Security: a backup is data, not configuration. Never let an imported file
      // redirect the locally stored Key or silently change the AI endpoint/model.
      // Courses and term are content and are restored with plans/memos.
      const current = store.getState().settings;
      next.settings.apiKey = current.apiKey;
      next.settings.apiBaseUrl = current.apiBaseUrl;
      next.settings.model = current.model;
      next.settings.theme = current.theme;
      next.settings.palette = current.palette;
      next.settings.language = current.language;
      // The timetable switch is a local preference like the theme/endpoint.
      // Imported course data is restored but stays dormant when this device is off.
      next.settings.timetableEnabled = current.timetableEnabled;
      next.settings.reminderEnabled = current.reminderEnabled;
      next.settings.reminderLeadMin = current.reminderLeadMin;
      if (store.getStatus().persistenceBlocked && replaceUnreadable === true) {
        // An unreadable disk value has no valid snapshot to restore with undo.
        // The recovery UI must obtain explicit consent before this path.
        store.update(s => Object.assign(s, next), { requirePersist: true, replaceUnreadable: true });
        return null;
      }
      return replaceContents(next);
    },
    clearContents() {
      return replaceContents({ ...store.getState(), plans: [], memos: [], decisions: [] });
    }
  };
}
