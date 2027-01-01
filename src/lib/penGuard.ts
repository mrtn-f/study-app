/*
 * Keeps the page still while the Apple Pencil works on it (writing, erasing, lasso, laser):
 *   - a palm or finger resting on the page during the stroke never scrolls it, wherever it touched down and until it
 *     lifts again, also when the Pencil lifted first;
 *   - a Pencil stroke that starts beside a page (the margin, the gap between two pages) doesn't scroll either while
 *     an ink tool is picked (`data-pen` on the page's ink layer);
 *   - a scroll that was already rolling when the Pencil came down is held where it was.
 * The listeners sit on the document and are there before a touch starts: iOS ignores ones added mid-touch.
 */
import { inkBusy } from './pinch';

const SCROLLERS = '.nb-scroll, .pdf-scroll';
const isStylus = (t: Touch) => (t as Touch & { touchType?: string }).touchType === 'stylus';

/** someone is writing: a stroke is being drawn, or one ended a moment ago and the next is likely. Saving and syncing wait */
export const writing = (ms = 700) => inkBusy.pen || performance.now() - inkBusy.last < ms;

let users = 0;
/** touches that were down during a stroke: they stay quiet until they lift */
const quiet = new Set<number>();
let hold: (() => void) | null = null;

const start = (e: TouchEvent) => {
  if (inkBusy.pen) for (const t of Array.from(e.touches)) quiet.add(t.identifier);
};
const move = (e: TouchEvent) => {
  if (!e.cancelable) return;
  const el = e.target instanceof Element ? e.target : null;
  const changed = Array.from(e.changedTouches);
  const stray = changed.some(isStylus) && !el?.closest('[data-ink-ignore], input, textarea, [contenteditable]') && !!el?.closest(SCROLLERS)?.querySelector('.ink-surface[data-pen]');
  if (inkBusy.pen || stray || changed.some((t) => quiet.has(t.identifier))) e.preventDefault();
};
const end = (e: TouchEvent) => {
  for (const t of Array.from(e.changedTouches)) quiet.delete(t.identifier);
};

/** while an ink surface is on the page */
export function guardPen() {
  if (!users++) {
    document.addEventListener('touchstart', start, { capture: true, passive: true });
    document.addEventListener('touchmove', move, { capture: true, passive: false });
    document.addEventListener('touchend', end, true);
    document.addEventListener('touchcancel', end, true);
  }
  return () => {
    if (--users) return;
    document.removeEventListener('touchstart', start, true);
    document.removeEventListener('touchmove', move, true);
    document.removeEventListener('touchend', end, true);
    document.removeEventListener('touchcancel', end, true);
    quiet.clear();
  };
}

/** a stroke starts on `host`: with a pen, its scroller stays exactly where it is until `penEnd` */
export function penStart(host: HTMLElement, pen: boolean) {
  inkBusy.pen = true;
  hold?.();
  const el = pen ? host.closest<HTMLElement>(SCROLLERS) : null;
  if (!el) return;
  const top = el.scrollTop;
  const left = el.scrollLeft;
  const keep = () => {
    if (Math.abs(el.scrollTop - top) > 0.5) el.scrollTop = top;
    if (Math.abs(el.scrollLeft - left) > 0.5) el.scrollLeft = left;
  };
  el.addEventListener('scroll', keep);
  hold = () => {
    el.removeEventListener('scroll', keep);
    hold = null;
  };
}

export function penEnd() {
  if (inkBusy.pen) inkBusy.last = performance.now();
  inkBusy.pen = false;
  hold?.();
}
