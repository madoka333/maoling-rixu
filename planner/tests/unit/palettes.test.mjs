import test from 'node:test';
import assert from 'node:assert/strict';
import { createRixu, emptyState } from '../../web/src/index.js';
import { palettes } from '../../web/src/domain/palettes.js';

function luminance(hex) {
  assert.match(hex, /^#[0-9a-f]{6}$/i);
  const values = hex.slice(1).match(/../g).map(part => parseInt(part, 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}

function readable(a, b, minimum = 4.5) {
  const [lo, hi] = [a, b].map(luminance).sort((x, y) => x - y);
  assert.ok((hi + 0.05) / (lo + 0.05) >= minimum, a + ' on ' + b);
}

function gradientSamples(from, to) {
  const [start, end] = [from, to].map(hex => hex.slice(1).match(/../g).map(pair => parseInt(pair, 16)));
  return Array.from({ length: 101 }, (_, step) => '#' + start.map((channel, i) =>
    Math.round(channel + (end[i] - channel) * step / 100).toString(16).padStart(2, '0')).join(''));
}

test('all palettes keep text, actions and timeline highlights readable', () => {
  assert.equal(new Set(palettes.map(p => p.id)).size, 6);
  for (const palette of palettes) {
    assert.match(palette.id, /^[a-z]{1,12}$/);
    for (const mode of ['light', 'dark']) {
      const values = palette[mode];
      const gradient = gradientSamples(values['hero-start'], values['hero-end']);
      for (const ink of ['text-primary', 'text-secondary', 'text-muted', 'action-color']) {
        for (const ground of ['paper', 'canvas', 'surface-2', 'surface-3', 'action-faint']) {
          readable(values[ink], values[ground]);
        }
        for (const color of gradient) readable(values[ink], color);
      }
      readable(values['border-strong'], values.paper, 3);
      readable(values['action-color'], mode === 'dark' ? values.canvas : '#ffffff');
    }
  }
});

test('legacy and unknown palettes fall back safely, restores preserve device colors', () => {
  const saved = emptyState();
  delete saved.settings.palette;
  const app = createRixu({ storage: { load: () => ({ state: saved }), save: () => null } });
  const settings = () => app.store.getState().settings;
  assert.equal(settings().palette, 'sea');
  app.settings.update({ palette: 'sakura', theme: 'dark' });
  const backup = app.settings.export();
  app.settings.update({ palette: 'sky', theme: 'system' });
  const undo = app.settings.import(backup);
  assert.equal(settings().palette, 'sky');
  assert.equal(settings().theme, 'system');
  undo();
  assert.equal(settings().palette, 'sky');
  app.settings.update({ palette: '../bad' });
  assert.equal(settings().palette, 'sea');
});

test('failed save keeps the previous palette', () => {
  const app = createRixu({ storage: { load: () => ({ state: emptyState() }), save: () => 'full' } });
  assert.throws(() => app.settings.update({ palette: 'sky' }), { code: 'PERSIST_FAILED' });
  assert.equal(app.store.getState().settings.palette, 'sea');
});
