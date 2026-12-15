import { readFileSync, readdirSync } from 'node:fs';
import { buildMessages } from '../../web/src/ai/prompt.js';
import { pack } from '../../web/src/i18n/pack.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, emptyState } from '../../web/src/index.js';
import { languageOf, languages } from '../../web/src/i18n/language.js';
import { tr, setLanguage } from '../../web/src/i18n/index.js';
import messages from '../../web/src/i18n/messages.json' with { type: 'json' };
import { dateCn, humanDuration, timeAgo } from '../../web/src/ui/format.js';

test('language is a device preference, including across restore and undo', () => {
  const saved = emptyState();
  delete saved.settings.language;
  const app = createRixu({ storage: { load: () => ({ state: saved }), save: () => null } });
  const current = () => app.store.getState().settings.language;
  assert.equal(current(), 'zh-CN');
  for (const bad of ['constructor', '__proto__', 'fr-FR', 'xx', ['de'], {}, null]) assert.equal(languageOf(bad), 'zh-CN');
  app.settings.update({ language: 'de' });
  const backup = app.settings.export();
  app.settings.update({ language: 'fr' });
  const undo = app.settings.import(backup);
  assert.equal(current(), 'fr');
  undo();
  assert.equal(current(), 'fr');
});

test('translations are plain text and retain all substitution tokens', () => {
  const placeholders = text => (text.match(/\{\d+\}/g) || []).sort();
  for (const [key, row] of Object.entries(messages)) {
    assert.equal(row.length, 4, key);
    for (const value of row) {
      assert.ok(value.trim(), key);
      assert.doesNotMatch(value, /[<>&"\u0000-\u001f]/u, key);
      assert.deepEqual(placeholders(value), placeholders(key), key);
    }
  }
});

test('locale changes invalidate date formats and preserve literal arguments', t => {
  t.after(() => setLanguage('zh-CN'));
  const date = new Date(2026, 1, 5, 12);
  for (const code of Object.keys(languages)) {
    setLanguage(code);
    assert.match(tr('{0} {1} 开始', '$&{1}', '12:00'), /\$&\{1\}/);
    assert.equal(tr('unmapped'), 'unmapped');
    if (code !== 'zh-CN') {
      assert.equal(dateCn('2026-02-05'), new Intl.DateTimeFormat(code, { month: 'short', day: 'numeric', weekday: 'short' }).format(date));
      assert.doesNotMatch(humanDuration(125) + timeAgo(+date, +date + 1), /小时|刚刚/);
    }
  }
  setLanguage('unknown');
  assert.equal(humanDuration(125), '2 小时 5 分');
  assert.equal(dateCn('2026-02-05'), '2月5日 周四');
});

test('language packs reject markup, bad columns, missing variables and delimiters', () => {
  for (const bad of ['<b>', '"', 'x\nx', '&copy;', '']) {
    assert.throws(() => pack({ test: ['one', 'two', 'three', bad] }));
  }
  assert.throws(() => pack({ '{0}': ['x', 'y', 'z', 'w'] }));
  assert.throws(() => pack({ key: ['x'] }));
  assert.throws(() => pack({ 'x\ny': ['a', 'b', 'c', 'd'] }));
});

test('every packed row is identical to its source in all five languages', t => {
  t.after(() => setLanguage('zh-CN'));
  for (const [index, code] of Object.keys(languages).entries()) {
    setLanguage(code);
    for (const [key, values] of Object.entries(messages)) {
      assert.equal(tr(key), index ? values[index - 1] : key, key);
    }
  }
});

test('literal UI messages and native widget labels have all four translations', () => {
  const source = new URL('../../web/src/', import.meta.url);
  for (const file of readdirSync(source, { recursive: true }).filter(name => name.endsWith('.js'))) {
    const code = readFileSync(new URL(file.replaceAll('\\', '/'), source), 'utf8');
    for (const [, key] of code.matchAll(/\btr\('([^']+)'/g)) assert.ok(Object.hasOwn(messages, key), key);
  }
  const native = new URL('../../android/app/src/main/', import.meta.url);
  const nativeMessages = JSON.parse(readFileSync(new URL('res/raw/native_i18n.json', native)));
  const args = text => (text.match(/%\d+\$[sd]/g) || []).sort();
  for (const [key, row] of Object.entries(nativeMessages)) {
    assert.equal(row.length, 4);
    for (const label of row) {
      assert.ok(label.length);
      assert.deepEqual(args(label), args(key), key);
    }
  }
  const java = new URL('java/io/github/madoka333/maolingrixu/', native);
  for (const file of readdirSync(java).filter(name => name.endsWith('.java'))) {
    const code = readFileSync(new URL(file, java), 'utf8');
    for (const [, key] of code.matchAll(/(?:NativeText\.get\([^,]+, |label\.apply\()"([^"]+)"/g)) {
      assert.ok(Object.hasOwn(nativeMessages, key), key);
    }
  }
});

test('optional AI requests change only the reply language and keep the same payload', () => {
  const context = { title: '新建计划', id: 'plan' };
  const normal = buildMessages(context);
  assert.deepEqual(buildMessages(context, 'unrecognized'), normal);
  for (const code of ['ja', 'fr', 'de', 'en']) {
    const messages = buildMessages(context, code);
    assert.deepEqual(messages[1], normal[1]);
    assert.notEqual(messages[0].content, normal[0].content);
  }
});
