/*
 * Touch zoom and pan for a scrolling column of pages (PDFs, notebooks), GoodNotes-style:
 *   - two fingers pinch AND pan at the same time; the pages follow the fingers live (a GPU transform), with a soft
 *     rubber band past the zoom limits;
 *   - on release the real zoom is set and the scroll position fixed in the same frame (flushSync), so the spot between
 *     the fingers stays exactly where it is: no jump, no flash. The spot is remembered as "x % / y % of page n"
 *     (`[data-zoom-anchor]` elements), because gaps and margins between pages don't grow with the zoom;
 *   - ⌃ + wheel (a trackpad pinch on the Mac) zooms smoothly around the pointer, once per frame;
 *   - optional quick taps: two fingers = undo, three fingers = redo (`onTaps`), like GoodNotes;
 *   - `onLive` reports the zoom while pinching (for a "125 %" pill).
 * One finger keeps the browser's own scrolling with its momentum.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';

interface Opts {
  min?: number;
  max?: number;
  onTaps?: (fingers: 2 | 3) => void;
  onLive?: (zoom: number, done: boolean) => void;
  /**
   * PDFs: two fingers above each other moving together squeeze the document between them (LiquidText) instead of
   * zooming out. `start` gets the two heights (client y) and says whether it takes over.
   */
  squeeze?: { start: (top: number, bottom: number) => boolean; move: (top: number, bottom: number) => void; end: () => void };
}

/** the anchor under a point: which page and where in it (0..1) */
function anchorAt(root: HTMLElement, x: number, y: number) {
  const els = Array.from(root.querySelectorAll<HTMLElement>('[data-zoom-anchor]'));
  let best: { el: HTMLElement; fx: number; fy: number; d: number } | null = null;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    const d = dx + dy;
    if (!best || d < best.d) best = { el, fx: (x - r.left) / (r.width || 1), fy: (y - r.top) / (r.height || 1), d };
    if (d === 0) break;
  }
  return best;
}

/** true while the Pencil (or a drawing pointer) works on a page, see lib/penGuard.ts: touches then neither pinch nor tap */
export const inkBusy = { pen: false };

/** set the zoom and keep `anchor` under the client point (x, y) — synchronously, before the next paint */
export function zoomKeeping(el: HTMLElement, anchor: ReturnType<typeof anchorAt>, x: number, y: number, apply: () => void, fallback: { f: number; mx: number; my: number }) {
  const top = el.scrollTop, left = el.scrollLeft;
  flushSync(apply);
  if (anchor && anchor.el.isConnected) {
    const r = anchor.el.getBoundingClientRect();
    el.scrollLeft += r.left + anchor.fx * r.width - x;
    el.scrollTop += r.top + anchor.fy * r.height - y;
  } else {
    el.scrollTop = (top + fallback.my) * fallback.f - fallback.my;
    el.scrollLeft = (left + fallback.mx) * fallback.f - fallback.mx;
  }
}

export function usePinchZoom(
  scroller: RefObject<HTMLElement | null>,
  inner: RefObject<HTMLElement | null>,
  zoom: number,
  setZoom: (fn: (z: number) => number) => void,
  deps: unknown[] = [],
  min = 0.5,
  max = 4,
  opts: Opts = {},
) {
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const o = useRef(opts);
  o.current = opts;
  useEffect(() => {
    const el = scroller.current;
    const pages = inner.current;
    if (!el || !pages) return;
    const clampZ = (z: number) => Math.max(min, Math.min(max, z));

    /* ---------------------------------------------------------------- pinch + pan */
    let pinch: { mode?: 'zoom' | 'squeeze'; tall: boolean; ys: [number, number]; d: number; z: number; m0: [number, number]; anchor: ReturnType<typeof anchorAt>; origin: [number, number] } | null = null;
    let f = 1;
    let last: [number, number] = [0, 0];
    // quick multi-finger taps; two in a row with the same number of fingers = a double tap
    let tap: { n: number; t: number; start: Map<number, [number, number]>; moved: boolean } | null = null;
    let prevTap: { n: number; t: number } | null = null;

    const fingers = (t: TouchList) => Array.from(t).filter((x) => (x as Touch & { touchType?: string }).touchType !== 'stylus');
    const dist = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const mid = (a: Touch, b: Touch): [number, number] => [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2];

    const begin = (a: Touch, b: Touch) => {
      const m0 = mid(a, b);
      const pr = pages.getBoundingClientRect();
      pinch = { tall: Math.abs(a.clientY - b.clientY) > 90 && Math.abs(a.clientX - b.clientX) < 0.6 * Math.abs(a.clientY - b.clientY), ys: [Math.min(a.clientY, b.clientY), Math.max(a.clientY, b.clientY)], d: Math.max(1, dist(a, b)), z: zoomRef.current, m0, anchor: anchorAt(pages, m0[0], m0[1]), origin: [m0[0] - pr.left, m0[1] - pr.top] };
      f = 1;
      last = m0;
      pages.style.transformOrigin = `${pinch.origin[0]}px ${pinch.origin[1]}px`;
    };
    const ts = (e: TouchEvent) => {
      // fingers resting on the page while the Pencil draws are no pinch and no tap
      if (inkBusy.pen) {
        tap = null;
        pinch = null;
        return;
      }
      const t = fingers(e.touches);
      if (!tap || t.length === 1) tap = { n: 0, t: e.timeStamp, start: new Map(), moved: false };
      for (const x of fingers(e.changedTouches)) tap.start.set(x.identifier, [x.clientX, x.clientY]);
      tap.n = Math.max(tap.n, t.length);
      if (t.length === 2) begin(t[0], t[1]);
      else if (t.length > 2) {
        if (pinch?.mode === 'squeeze') o.current.squeeze?.end();
        pinch = null;
      }
    };
    const tm = (e: TouchEvent) => {
      const t = fingers(e.touches);
      if (tap)
        for (const x of fingers(e.changedTouches)) {
          const s = tap.start.get(x.identifier);
          if (s && Math.hypot(x.clientX - s[0], x.clientY - s[1]) > 12) tap.moved = true;
        }
      if (!pinch || t.length !== 2 || inkBusy.pen) return;
      e.preventDefault();
      const ys: [number, number] = [Math.min(t[0].clientY, t[1].clientY), Math.max(t[0].clientY, t[1].clientY)];
      if (!pinch.mode) {
        const by = dist(t[0], t[1]) - pinch.d;
        // wait a moment to see where the fingers go (only when they could squeeze at all)
        if (o.current.squeeze && pinch.tall && pinch.z <= 1.05 && Math.abs(by) < 9) return;
        pinch.mode = o.current.squeeze && pinch.tall && pinch.z <= 1.05 && by < 0 && o.current.squeeze.start(...pinch.ys) ? 'squeeze' : 'zoom';
      }
      if (pinch.mode === 'squeeze') return o.current.squeeze?.move(...ys);
      const raw = (pinch.z * dist(t[0], t[1])) / pinch.d;
      // a soft rubber band past the limits
      const z = raw > max ? max * (1 + Math.log(raw / max) * 0.25) : raw < min ? min * (1 - Math.log(min / raw) * 0.25) : raw;
      f = z / pinch.z;
      last = mid(t[0], t[1]);
      const dx = last[0] - pinch.m0[0], dy = last[1] - pinch.m0[1];
      pages.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${f})`;
      o.current.onLive?.(clampZ(z), false);
    };
    const te = (e: TouchEvent) => {
      const left = fingers(e.touches).length;
      if (tap && left === 0) {
        const quick = e.timeStamp - tap.t < 320 && !tap.moved && Math.abs(f - 1) < 0.04;
        if (quick && (tap.n === 2 || tap.n === 3)) {
          // the second tap must start soon after the first one ended, with as many fingers
          if (prevTap && prevTap.n === tap.n && tap.t - prevTap.t < 380) {
            prevTap = null;
            o.current.onTaps?.(tap.n as 2 | 3);
          } else prevTap = { n: tap.n, t: e.timeStamp };
        } else prevTap = null;
        tap = null;
      }
      if (!pinch || left >= 2) return;
      const p = pinch;
      pinch = null;
      if (p.mode === 'squeeze') return o.current.squeeze?.end();
      const z = +clampZ(p.z * f).toFixed(3);
      const [mx, my] = last;
      const r = el.getBoundingClientRect();
      zoomKeeping(
        el,
        p.anchor,
        mx,
        my,
        () => {
          pages.style.transform = '';
          setZoom(() => z);
        },
        { f: z / p.z, mx: mx - r.left, my: my - r.top },
      );
      o.current.onLive?.(z, true);
      // the remaining finger continues as a normal scroll
    };

    /* ---------------------------------------------------------------- ⌃ wheel (trackpad pinch) */
    let wheelF = 1;
    let wheelAt: [number, number] = [0, 0];
    let wheelRaf = 0;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      wheelF *= Math.exp(-e.deltaY / 160);
      wheelAt = [e.clientX, e.clientY];
      if (wheelRaf) return;
      wheelRaf = requestAnimationFrame(() => {
        wheelRaf = 0;
        const z0 = zoomRef.current;
        const z = +clampZ(z0 * wheelF).toFixed(3);
        wheelF = 1;
        if (z === z0) return;
        const r = el.getBoundingClientRect();
        zoomKeeping(el, anchorAt(pages, wheelAt[0], wheelAt[1]), wheelAt[0], wheelAt[1], () => setZoom(() => z), { f: z / z0, mx: wheelAt[0] - r.left, my: wheelAt[1] - r.top });
        o.current.onLive?.(z, true);
      });
    };

    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te);
    el.addEventListener('touchcancel', te);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      if (wheelRaf) cancelAnimationFrame(wheelRaf);
      pages.style.transform = '';
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      el.removeEventListener('touchcancel', te);
      el.removeEventListener('wheel', wheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** zoom by a factor around the middle of the scroller (buttons, ⌘+ / ⌘−) */
export function zoomAtCentre(el: HTMLElement, pages: HTMLElement, z0: number, z: number, setZoom: (fn: (z: number) => number) => void) {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  zoomKeeping(el, anchorAt(pages, x, y), x, y, () => setZoom(() => z), { f: z / z0, mx: r.width / 2, my: r.height / 2 });
}
