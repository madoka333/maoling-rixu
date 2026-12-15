/* Runs before the stylesheet so there is no light flash on a dark device. */
(function () {
  var mode = 'system', palette = 'sea';
  try {
    var raw = localStorage.getItem('maolingrixu.state.v1');
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.settings && ['zh-CN', 'en', 'ja', 'de', 'fr'].indexOf(parsed.settings.language) >= 0) {
        document.documentElement.lang = parsed.settings.language;
      }
      if (parsed && parsed.settings && ['system', 'light', 'dark'].indexOf(parsed.settings.theme) >= 0) {
        mode = parsed.settings.theme;
        if (typeof parsed.settings.palette === 'string' && /^[a-z]{1,12}$/.test(parsed.settings.palette)) {
          palette = parsed.settings.palette;
        }
      }
    }
  } catch (e) { /* private mode / unreadable storage: keep system */ }
  var dark = mode === 'dark' || (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.palette = palette;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#121520' : '#f5faf9');
})();
