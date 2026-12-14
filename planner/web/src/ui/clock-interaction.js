// An input blur can fire between pressing a button and the browser's click.
// Replacing the main view in that interval silently discards the activation.
export function deferClockDuringPress(root, refresh) {
  let pointer = null, space = false, pending = false, fallback = null;

  function release() {
    clearTimeout(fallback);
    pointer = null;
    space = false;
    if (pending) {
      pending = false;
      setTimeout(refresh, 0);
    }
  }

  // A drag or an interrupted tap might never emit a click.
  function waitForClick() {
    clearTimeout(fallback);
    fallback = setTimeout(release, 400);
  }

  root.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    clearTimeout(fallback);
    pointer = event.pointerId;
  }, true);
  window.addEventListener('pointerup', event => {
    if (event.pointerId === pointer) waitForClick();
  }, true);
  window.addEventListener('pointercancel', event => {
    if (event.pointerId === pointer) release();
  }, true);
  root.addEventListener('keydown', event => {
    if (event.key === ' ' && event.target.closest?.('button, summary, [role="button"]')) space = true;
  }, true);
  window.addEventListener('keyup', event => {
    if (space && event.key === ' ') waitForClick();
  }, true);
  window.addEventListener('click', release);
  window.addEventListener('blur', release);

  return () => {
    if (pointer == null && !space) return false;
    pending = true;
    return true;
  };
}
