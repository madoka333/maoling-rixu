/* Runs before the stylesheet so there is no light flash on a dark device. */
import { paletteFor } from './src/domain/palettes.js';

let mode = 'system', palette = 'sea';
try {
  const raw = localStorage.getItem('maolingrixu.state.v1');
  const settings = raw && JSON.parse(raw)?.settings;
  if (settings) {
    if (['zh-CN', 'en', 'ja', 'de', 'fr'].includes(settings.language)) {
      document.documentElement.lang = settings.language;
    }
    if (['system', 'light', 'dark'].includes(settings.theme)) mode = settings.theme;
    palette = settings.palette;
  }
} catch (e) { /* private mode / unreadable storage: keep system */ }
const dark = mode === 'dark' || (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
const choice = paletteFor(palette);
document.documentElement.dataset.palette = choice.id;
document.documentElement.dataset.theme = dark ? 'dark' : 'light';
document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
const meta = document.querySelector('meta[name="theme-color"]');
if (meta) meta.setAttribute('content', (dark ? choice.dark : choice.light).canvas);
