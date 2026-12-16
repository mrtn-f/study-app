/*
 * iPad / iPhone: holding a finger on something opens its right-click menu (navigator rows, cards …). iOS never sends
 * `contextmenu`, so after 0.5 s without moving we dispatch one at the finger; the click that follows the lift is
 * swallowed so the row doesn't also open. Text fields, editable text, PDF text and drawing surfaces keep iOS's own
 * long-press (selection, loupe).
 */
const HOLD = 500;
const SKIP = 'input, textarea, select, [contenteditable], .textLayer, .ink-layer, .nb-sheet, .ws-card, .pdf-page';

export function installLongPress() {
  let timer = 0;
  let start: { x: number; y: number; target: Element } | null = null;
  let fired = false;
  document.addEventListener(
    'touchstart',
    (e) => {
      fired = false;
      if (e.touches.length !== 1) return void (start = null);
      const t = e.touches[0];
      const target = t.target as Element;
      if (target.closest?.(SKIP)) return void (start = null);
      start = { x: t.clientX, y: t.clientY, target };
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!start) return;
        fired = true;
        start.target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, button: 2 }));
        navigator.vibrate?.(8);
      }, HOLD);
    },
    { passive: true },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      const t = e.touches[0];
      if (start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 8) {
        window.clearTimeout(timer);
        start = null;
      }
    },
    { passive: true },
  );
  const end = () => {
    window.clearTimeout(timer);
    start = null;
  };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });
  // the tap that ends a long press must not also open / activate the row
  document.addEventListener(
    'click',
    (e) => {
      if (fired) {
        fired = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
}
