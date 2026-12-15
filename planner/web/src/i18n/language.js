// Wire identifiers are shared with the Android shell and the Windows app.
// The picker uses autonyms so it remains usable after an accidental switch.
export const languages = Object.freeze({
  'zh-CN': '简体中文', en: 'English', ja: '日本語', de: 'Deutsch', fr: 'Français'
});

export function languageOf(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(languages, value) ? value : 'zh-CN';
}
