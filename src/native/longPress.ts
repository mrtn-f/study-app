/*
 * iPad / iPhone: holding a finger on something opens its right-click menu (navigator rows, cards …). iOS never sends
 * `contextmenu`, so after 0.5 s without moving we dispatch one at the finger; the click that follows the lift is
 * swallowed so the row doesn't also open. Text fields, editable text, PDF text, drawing surfaces and the document buttons and a start screen's widgets while they are arranged (held to drag them, ToolBox.tsx, HomeGrid.tsx) keep iOS's own
 * long-press (selection, loupe).
 * When a menu opens, the thing that was held lifts like on iOS: a copy of it scales up over a blurred, dimmed page and
 * the menu moves next to it (`lift`); both go when the menu closes.
 */
const HOLD = 500;
const SKIP = 'input, textarea, select, [contenteditable], .textLayer, .ink-layer, .nb-sheet, .ws-card, .pdf-page, .tbi, .gallery .g-frame, .hm-edit .hw, .hm-tray';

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
        const target = start.target;
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, button: 2 }));
        navigator.vibrate?.(8);
        requestAnimationFrame(() => lift(target));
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
  // the mouse events iOS sends after the finger lifts must not close the menu that just opened
  document.addEventListener(
    'mousedown',
    (e) => {
      if (fired) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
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

/* ------------------------------------------------------------------ the lifted preview */
const LIFT = 'button, a, li, [role="button"], [draggable="true"], [class*="card"], [class*="row"], .tr';

function lift(target: Element) {
  const pops = document.querySelectorAll<HTMLElement>('.fp-pop');
  const pop = pops[pops.length - 1];
  if (!pop || !pop.querySelector('.ctx-menu')) return;
  let el = target.closest(LIFT) as HTMLElement | null;
  const r0 = el?.getBoundingClientRect();
  if (!el || !r0 || r0.width * r0.height > window.innerWidth * window.innerHeight * 0.35 || r0.width < 24) el = null;

  const dim = document.createElement('div');
  dim.className = 'lp-dim';
  document.body.appendChild(dim);
  let clone: HTMLElement | null = null;
  if (el && r0) {
    clone = el.cloneNode(true) as HTMLElement;
    clone.removeAttribute('id');
    clone.classList.add('lp-lift');
    const cs = getComputedStyle(el);
    Object.assign(clone.style, {
      left: `${r0.left}px`,
      top: `${r0.top}px`,
      width: `${r0.width}px`,
      height: `${r0.height}px`,
      margin: '0',
      borderRadius: cs.borderRadius === '0px' ? '14px' : cs.borderRadius,
      background: cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'var(--panel-solid)' : cs.backgroundColor,
      color: cs.color,
      font: cs.font,
    });
    document.body.appendChild(clone);
    // the menu goes below the lifted thing (or above it when there's no room)
    const pr = { width: pop.offsetWidth, height: pop.offsetHeight }; // not the rect: the menu is still scaling in
    const gap = 14;
    let top: number | null = null;
    if (r0.bottom + gap + pr.height < window.innerHeight - 8) top = r0.bottom + gap;
    else if (r0.top - gap - pr.height > 8) top = r0.top - gap - pr.height;
    let left = Math.max(8, Math.min(r0.left, window.innerWidth - pr.width - 8));
    if (top === null) {
      // no room above or below: beside it
      top = Math.max(8, Math.min(r0.top, window.innerHeight - pr.height - 8));
      left = r0.right + gap + pr.width < window.innerWidth - 8 ? r0.right + gap : Math.max(8, r0.left - gap - pr.width);
    }
    pop.style.top = `${top}px`;
    pop.style.bottom = 'auto';
    pop.style.left = `${left}px`;
  }
  const done = () => {
    obs.disconnect();
    dim.classList.add('out');
    clone?.classList.add('out');
    window.setTimeout(() => (dim.remove(), clone?.remove()), 180);
  };
  const obs = new MutationObserver(() => {
    if (!pop.isConnected) done();
  });
  obs.observe(document.body, { childList: true });
}
