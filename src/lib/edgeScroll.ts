/*
 * Scrolling while dragging: with the pointer near the top / bottom edge of the pane (or past it) the pane scrolls,
 * faster the closer it gets, so a dragged block (line generator, picture, gallery picture) can be taken anywhere in a
 * long note. `onScroll` runs after each step so the drag can measure its drop spot again (the pointer stood still,
 * the text moved under it).
 */
import { viewH } from './viewport';

/** px per ms for a pointer at `y` in a pane from `top` to `bottom` (negative = up); 0 outside the edge zones */
export function edgeSpeed(y: number, top: number, bottom: number, zone = 70, max = 1.6): number {
  const z = Math.max(16, Math.min(zone, (bottom - top) / 4));
  let k = 0;
  if (y < top + z) k = -(top + z - y) / z;
  else if (y > bottom - z) k = (y - (bottom - z)) / z;
  // past the edge counts a little more, but not without end
  k = Math.max(-1.5, Math.min(1.5, k));
  return Math.sign(k) * k * k * max;
}

export function edgeScroller(pane: Element | null, onScroll: () => void) {
  let y: number | null = null;
  let raf = 0;
  let last = 0;
  let carry = 0;
  const box = () => {
    if (!pane || pane === document.scrollingElement) return { top: 0, bottom: viewH() };
    const r = pane.getBoundingClientRect();
    return { top: Math.max(0, r.top), bottom: Math.min(viewH(), r.bottom) };
  };
  const tick = (t: number) => {
    raf = 0;
    if (!pane || y === null) return;
    const { top, bottom } = box();
    const v = edgeSpeed(y, top, bottom);
    if (!v) {
      last = 0;
      return;
    }
    const dt = last ? Math.min(48, t - last) : 16;
    last = t;
    carry += v * dt;
    const step = Math.trunc(carry);
    if (step) {
      carry -= step;
      const before = pane.scrollTop;
      pane.scrollTop = before + step;
      if (pane.scrollTop !== before) onScroll();
    }
    raf = requestAnimationFrame(tick);
  };
  return {
    /** the pointer's height on screen (call on every pointermove) */
    move(clientY: number) {
      y = clientY;
      if (!raf) raf = requestAnimationFrame(tick);
    },
    stop() {
      y = null;
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
      carry = 0;
    },
  };
}
