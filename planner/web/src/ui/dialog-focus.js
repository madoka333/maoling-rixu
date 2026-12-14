export function trapDialogTab(event, dialog) {
  if (event.key !== 'Tab' || !dialog) return;
  const items = [...dialog.querySelectorAll('a[href], button, input, textarea, select, [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length
      && getComputedStyle(el).visibility !== 'hidden');
  const active = document.activeElement;
  const first = items[0], last = items[items.length - 1];
  if (!first) {
    event.preventDefault();
    dialog.focus({ preventScroll: true });
  } else if (!items.includes(active) || (event.shiftKey ? active === first : active === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
  }
}
