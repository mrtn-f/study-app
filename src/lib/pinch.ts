/*
 * Touch zoom and pan for a scrolling column of pages (PDFs, notebooks), GoodNotes-style:
 *   - two fingers pinch AND pan at the same time; the pages follow the fingers live (a GPU transform), with a soft
 *     rubber band past the zoom limits;
 *   - on release the real zoom is set and the scroll position fixed in the same frame (flushSync), and what is left between
 *     the picture under the fingers and its place in the page (past a limit or an edge, a pan with momentum) glides away
 *     (`glide`, on the compositor). The spot between the fingers is exact: it is remembered as "x % / y % of page n"
 *     (`[data-zoom-anchor]` elements), because gaps and margins between pages don't grow with the zoom;
 *   - a glide can be caught in mid-air by the next pinch, which goes on from what is on the screen;
 *   - ⌃ + wheel (a trackpad pinch) works the same way: a live transform around the pointer, the real zoom once it rests;
 *   - the zoom buttons glide too (`zoomAtCentre`);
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
export const inkBusy = { pen: false, last: -1e9 };

/** true while the pages are pinched or glide to their place: nothing is painted anew then (lib/inkTiles.ts) */
export const zooming = { on: false };

/** set the zoom and keep `anchor` under the client point (x, y) — synchronously, before the next paint */
function zoomKeeping(el: HTMLElement, anchor: Anchor, x: number, y: number, apply: () => void, fallback: { f: number; mx: number; my: number }) {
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

type Anchor = ReturnType<typeof anchorAt>;
/** what the pages are moved and scaled by on top of their layout (transform-origin 0 0) */
interface Shift {
  x: number;
  y: number;
  s: number;
}
const REST: Shift = { x: 0, y: 0, s: 1 };
const css = (m: Shift) => `translate(${m.x}px, ${m.y}px) scale(${m.s})`;
const gliding = new WeakMap<HTMLElement, { stop: () => void }>();

let arrive: (() => void) | null = null;
/** the pen comes down while the pages still glide: they are where they were going at once, or the line would be drawn on a moving page */
export function endGlide() {
  arrive?.();
  arrive = null;
}

/** the shift on the screen right now, also in the middle of a glide */
function shiftOf(pages: HTMLElement): Shift {
  const t = getComputedStyle(pages).transform;
  const m = /^matrix\(([^)]+)\)/.exec(t)?.[1].split(',').map(Number);
  return m ? { x: m[4], y: m[5], s: m[0] } : REST;
}
/** stop a glide where it is; what is on the screen doesn't move */
function catchIt(pages: HTMLElement): Shift {
  const m = shiftOf(pages);
  gliding.get(pages)?.stop();
  pages.style.transformOrigin = '0 0';
  pages.style.transform = m === REST || (m.x === 0 && m.y === 0 && m.s === 1) ? '' : css(m);
  return m;
}
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Give the pages their new zoom and let them glide there from what is on the screen now. `at` = where the anchor is on the
 * screen, `to` = where it should come to rest (the scroller's edges have the last word), `was` / `z` = the zoom shown now /
 * the new one.
 */
function glide(el: HTMLElement, pages: HTMLElement, anchor: Anchor, at: [number, number], to: [number, number], was: number, z: number, before: number, setZoom: (fn: (z: number) => number) => void, ms: number, each?: (done: boolean) => void) {
  const r = el.getBoundingClientRect();
  gliding.get(pages)?.stop();
  zooming.on = true;
  zoomKeeping(
    el,
    anchor,
    to[0],
    to[1],
    () => {
      pages.style.transform = '';
      setZoom(() => z);
    },
    { f: z / before, mx: to[0] - r.left, my: to[1] - r.top },
  );
  const rest = () => {
    zooming.on = false;
    // the painters look again where everything is
    el.dispatchEvent(new Event('scroll'));
    each?.(true);
  };
  const a = anchor?.el.isConnected ? anchor.el.getBoundingClientRect() : null;
  if (!a || !anchor || calm() || !pages.animate) return rest();
  const o = pages.getBoundingClientRect();
  const from = startOf([a.left + anchor.fx * a.width - o.left, a.top + anchor.fy * a.height - o.top], [at[0] - o.left, at[1] - o.top], was / z);
  if (Math.abs(from.x) < 0.5 && Math.abs(from.y) < 0.5 && Math.abs(from.s - 1) < 0.001) return rest();
  pages.style.transformOrigin = '0 0';
  const run = pages.animate([{ transform: css(from) }, { transform: css(REST) }], { duration: ms, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)' });
  let raf = 0;
  const frame = () => {
    each?.(false);
    raf = requestAnimationFrame(frame);
  };
  if (each) raf = requestAnimationFrame(frame);
  const end = () => {
    cancelAnimationFrame(raf);
    if (gliding.get(pages) === me) gliding.delete(pages);
  };
  const me = { stop: () => (run.cancel(), end(), (zooming.on = false)) };
  gliding.set(pages, me);
  arrive = () => gliding.get(pages) === me && (me.stop(), rest());
  run.onfinish = () => (end(), rest());
}

/** the shift that shows the content point `c` at `at`, scaled by `s` (all measured from the pages' top left corner) */
export const startOf = (c: [number, number], at: [number, number], s: number): Shift => ({ s, x: at[0] - s * c[0], y: at[1] - s * c[1] });

/** a soft rubber band past the limits, and back: the finger's zoom for a zoom on the screen */
export const band = (raw: number, min: number, max: number) => (raw > max ? max * (1 + Math.log(raw / max) * 0.25) : raw < min ? min * (1 - Math.log(min / raw) * 0.25) : raw);
export const unband = (z: number, min: number, max: number) => (z > max ? max * Math.exp((z / max - 1) * 4) : z < min ? min * Math.exp((z / min - 1) * 4) : z);

/** how far a pan runs on after the fingers left: px, from the last moments of its path ([time, x, y]) */
export function runOn(path: [number, number, number][], now: number): [number, number] {
  const p = path.filter((q) => now - q[0] < 90);
  if (p.length < 2) return [0, 0];
  const [a, b] = [p[0], p[p.length - 1]];
  const dt = b[0] - a[0];
  if (dt < 12 || now - b[0] > 50) return [0, 0];
  const vx = (b[1] - a[1]) / dt, vy = (b[2] - a[2]) / dt;
  if (Math.hypot(vx, vy) < 0.25) return [0, 0];
  const far = (v: number) => Math.max(-900, Math.min(900, v * 260));
  return [far(vx), far(vy)];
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
    /** the pages in hand: `o` their corner without the shift, `c` the point held (in their own px), `z` the layout's zoom */
    interface Hold {
      z: number;
      o: [number, number];
      c: [number, number];
      anchor: Anchor;
      raw: number;
      at: [number, number];
      now: number;
    }
    const grab = (x: number, y: number): Hold => {
      const m = catchIt(pages);
      const r = pages.getBoundingClientRect();
      const o: [number, number] = [r.left - m.x, r.top - m.y];
      const z = zoomRef.current;
      return { z, o, c: [(x - r.left) / m.s, (y - r.top) / m.s], anchor: anchorAt(pages, x, y), raw: unband(z * m.s, min, max), at: [x, y], now: z * m.s };
    };
    /** put the held point at (x, y) with this zoom, exactly */
    const hold = (h: Hold, raw: number, x: number, y: number) => {
      h.now = band(raw, min, max);
      zooming.on = true;
      h.at = [x, y];
      pages.style.transform = css(startOf(h.c, [x - h.o[0], y - h.o[1]], h.now / h.z));
      o.current.onLive?.(clampZ(h.now), false);
    };
    const release = (h: Hold, z: number, on: [number, number] = [0, 0]) =>
      glide(el, pages, h.anchor, h.at, [h.at[0] + on[0], h.at[1] + on[1]], h.now, z, h.z, setZoom, on[0] || on[1] ? 560 : 340, (done) => o.current.onLive?.(z, done));

    let pinch: { mode?: 'zoom' | 'squeeze'; tall: boolean; ys: [number, number]; d: number; h: Hold; path: [number, number, number][]; next: [number, number, number] | null } | null = null;
    let raf = 0;
    /** how much the last pinch zoomed (a quick tap with two fingers hardly does) */
    let f = 1;
    // quick multi-finger taps; two in a row with the same number of fingers = a double tap
    let tap: { n: number; t: number; start: Map<number, [number, number]>; moved: boolean } | null = null;
    let prevTap: { n: number; t: number } | null = null;

    const fingers = (t: TouchList) => Array.from(t).filter((x) => (x as Touch & { touchType?: string }).touchType !== 'stylus');
    const dist = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const mid = (a: Touch, b: Touch): [number, number] => [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2];

    const begin = (a: Touch, b: Touch) => {
      wheelEnd();
      const m0 = mid(a, b);
      const d = Math.max(1, dist(a, b));
      pinch = { tall: Math.abs(a.clientY - b.clientY) > 90 && Math.abs(a.clientX - b.clientX) < 0.6 * Math.abs(a.clientY - b.clientY), ys: [Math.min(a.clientY, b.clientY), Math.max(a.clientY, b.clientY)], d, h: grab(...m0), path: [], next: null };
      f = 1;
    };
    /** once per frame, with the fingers' last position */
    const show = () => {
      raf = 0;
      const p = pinch;
      if (!p?.next) return;
      const [d, x, y] = p.next;
      p.next = null;
      hold(p.h, (p.h.raw * d) / p.d, x, y);
      f = d / p.d;
    };
    /** the pages rest where they are (a third finger, the pen) */
    const drop = () => {
      const p = pinch;
      pinch = null;
      cancelAnimationFrame(raf);
      raf = 0;
      if (p?.mode === 'squeeze') o.current.squeeze?.end();
      else if (p) release(p.h, +clampZ(p.h.now).toFixed(3));
    };
    const ts = (e: TouchEvent) => {
      // fingers resting on the page while the Pencil draws are no pinch and no tap
      if (inkBusy.pen) {
        tap = null;
        if (pinch) drop();
        return;
      }
      const t = fingers(e.touches);
      if (!tap || t.length === 1) tap = { n: 0, t: e.timeStamp, start: new Map(), moved: false };
      for (const x of fingers(e.changedTouches)) tap.start.set(x.identifier, [x.clientX, x.clientY]);
      tap.n = Math.max(tap.n, t.length);
      if (t.length === 2) begin(t[0], t[1]);
      else if (t.length > 2 && pinch) drop();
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
        if (o.current.squeeze && pinch.tall && pinch.h.now <= 1.05 && Math.abs(by) < 9) return;
        pinch.mode = o.current.squeeze && pinch.tall && pinch.h.now <= 1.05 && by < 0 && o.current.squeeze.start(...pinch.ys) ? 'squeeze' : 'zoom';
      }
      if (pinch.mode === 'squeeze') return o.current.squeeze?.move(...ys);
      const m = mid(t[0], t[1]);
      pinch.next = [dist(t[0], t[1]), m[0], m[1]];
      pinch.path.push([e.timeStamp, m[0], m[1]]);
      if (pinch.path.length > 24) pinch.path.shift();
      raf ||= requestAnimationFrame(show);
    };
    const te = (e: TouchEvent) => {
      const left = fingers(e.touches).length;
      let tapped = false;
      if (raf) (cancelAnimationFrame(raf), show());
      if (tap && left === 0) {
        const quick = e.timeStamp - tap.t < 320 && !tap.moved && Math.abs(f - 1) < 0.04;
        tapped = quick && tap.n > 1;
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
      // a tap that wobbled a little doesn't change the zoom
      const still = tapped || (e.timeStamp - (tap?.t ?? -1e9) < 320 && tap?.moved === false && Math.abs(f - 1) < 0.04);
      // the pan runs on like a scroll when both fingers left together; the zoom stays exactly as it was let go
      release(p.h, +clampZ(still ? p.h.z : p.h.now).toFixed(3), left || still ? undefined : runOn(p.path, e.timeStamp));
      // the remaining finger continues as a normal scroll
    };

    /* ---------------------------------------------------------------- ⌃ wheel (trackpad pinch) */
    let wheeling: { h: Hold; raw: number } | null = null;
    let wheelRaf = 0;
    let wheelRest = 0;
    const wheelEnd = () => {
      window.clearTimeout(wheelRest);
      cancelAnimationFrame(wheelRaf);
      wheelRaf = 0;
      const w = wheeling;
      wheeling = null;
      if (w) release(w.h, +clampZ(w.h.now).toFixed(3));
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return wheelEnd();
      e.preventDefault();
      if (pinch) return;
      const w = (wheeling ??= (() => {
        const h = grab(e.clientX, e.clientY);
        return { h, raw: h.raw };
      })());
      w.raw *= Math.exp(-e.deltaY / 160);
      wheelRaf ||= requestAnimationFrame(() => {
        wheelRaf = 0;
        if (wheeling) hold(wheeling.h, wheeling.raw, ...wheeling.h.at);
      });
      window.clearTimeout(wheelRest);
      wheelRest = window.setTimeout(() => {
        if (wheelRaf && wheeling) hold(wheeling.h, wheeling.raw, ...wheeling.h.at);
        wheelEnd();
      }, 130);
    };

    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te);
    el.addEventListener('touchcancel', te);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      window.clearTimeout(wheelRest);
      cancelAnimationFrame(wheelRaf);
      cancelAnimationFrame(raf);
      gliding.get(pages)?.stop();
      zooming.on = false;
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
export function zoomAtCentre(el: HTMLElement, pages: HTMLElement, z0: number, z: number, setZoom: (fn: (z: number) => number) => void, each?: () => void) {
  const m = catchIt(pages);
  const r = el.getBoundingClientRect();
  const c: [number, number] = [r.left + r.width / 2, r.top + r.height / 2];
  glide(el, pages, anchorAt(pages, ...c), c, c, z0 * m.s, z, z0, setZoom, 320, each);
}
