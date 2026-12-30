/*
 * Ink on a page (PDF pages, notebook sheets): an SVG over the page that draws strokes, erases, lassoes, makes shapes
 * and shows a laser pointer. Built for the Apple Pencil, works with a mouse, a pen tablet and fingers:
 *   - the Pencil always draws (with the chosen tool, or the pen in select / scroll mode) and never scrolls or selects
 *     text: its touches are cancelled before Safari can use them (touchType 'stylus');
 *   - fingers: `fingerDraws` false = never draw (the iPad default in notebooks, like GoodNotes' "Apple Pencil only"),
 *     true = draw with a drawing tool; left out = draw until a Pencil shows up (palm rejection);
 *   - every pointer sample (getCoalescedEvents: the Pencil reports 240 per second) with pressure, through the
 *     stabiliser ("Smoothing", lib/inkGeom.ts) when it is on;
 *   - the stroke being drawn is on a canvas of its own (lib/liveInk.ts), so writing never waits for React or the page;
 *     finished pen strokes stay on a canvas too until you pause (`wet`, `LAND_MS`), then the page takes them all at once;
 *   - the look comes from lib/inkRender.ts (pressure-shaped outlines per pen type), so exports match the screen;
 *   - eraser: whole strokes or small segments (`opts.eraser`), one undo step per drag, a ring shows its size;
 *   - shapes: drag a shape, or draw one roughly ("Auto") and it becomes a perfect one; with the pen, holding still at
 *     the end of a line snaps it too (`opts.holdToShape`);
 *   - lasso: the loop is handed to the page (`onLasso`), which selects what it touches;
 *   - laser: a glowing dot, a fading tail, or lines that stay while you point (`opts.laserMode`), never saved;
 *   - tidy (`opts.tidy`): a moment after you stop writing, the words just written are levelled and set on the line,
 *     animated (lib/inkGeom.ts tidyWords) — one undo step of its own.
 * Listeners sit on the parent element, so the SVG itself can let clicks and text selection through.
 * Strokes are in page coordinates: x 0..1 of the width, y 0..1 of the height (`ratio` = height / width).
 */
import { roundStroke } from '../lib/inkSize';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LiveInk } from '../lib/liveInk';
import type { InkStroke, PenType, ShapeKind } from '../types';
import { baseWidth, inkPaths, type InkPath } from '../lib/inkRender';
import { guardPen, penEnd, penStart } from '../lib/penGuard';
import { eraseSegments, evenShape, recognizeShape, ruledLines, PenPressure, shapeFromDrag, Stabilizer, strokesHit, tidyWords, toStrokePts, trimLift, type Mat, type Pt, type ShapeFit } from '../lib/inkGeom';

export type LaserMode = 'dot' | 'trail' | 'stay';
/** the "stay" laser: how long it stays after the pen lifts, then how long it takes to fade (ms) */
export const LASER_HOLD = 1000,
  LASER_FADE = 1000;

export type InkTool = 'none' | 'pen' | 'marker' | 'eraser' | 'lasso' | 'shape' | 'laser';

export interface EraserOpts {
  /** whole strokes, or small segments of them */
  mode: 'stroke' | 'segment';
  /** radius multiplier (1 ≈ 8 px on a 1000 px page) */
  size: number;
  /** leave pen ink alone, erase only the highlighter */
  markerOnly?: boolean;
}

export interface InkOptions {
  pen?: PenType;
  /** live smoothing 0..1 */
  smoothing?: number;
  holdToShape?: boolean;
  shape?: ShapeKind | 'auto';
  shapeFill?: boolean;
  eraser?: EraserOpts;
  laserColor?: string;
  /** dot: only the tip · trail: a short tail that fades · stay: everything drawn stays while you point, then fades
   *  1 s after the pen lifts (gone after 2 s; touching down again brings it all back) */
  laserMode?: LaserMode;
  /** see the header */
  fingerDraws?: boolean;
  /** false = with tool 'none' a pen doesn't draw either (PDF: highlighting text, cutting out, linking) */
  penDraws?: boolean;
  /** tidy words after writing; `template` gives the ruled lines to sit them on */
  tidy?: boolean;
  template?: string;
}

let pencilSeen = false;
const pencilListeners = new Set<() => void>();
/** true once an Apple Pencil (or any pen) touched the screen in this session */
export function usePencilSeen() {
  const [seen, setSeen] = useState(pencilSeen);
  useEffect(() => {
    const f = () => setSeen(true);
    pencilListeners.add(f);
    return () => void pencilListeners.delete(f);
  }, []);
  return seen;
}
export const pencilWasSeen = () => pencilSeen;
function notePencil() {
  if (pencilSeen) return;
  pencilSeen = true;
  pencilListeners.forEach((f) => f());
}

/** the old centre-line helpers (kept for callers that draw simple previews) */
export const strokePath = (s: InkStroke, ratio: number) =>
  s.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * 1000).toFixed(1)} ${(y * 1000 * ratio).toFixed(1)}`).join(' ');
export const strokeWidth = (s: InkStroke) => {
  const avg = s.pts.reduce((a, p) => a + p[2], 0) / s.pts.length;
  return s.width * 1000 * (s.tool === 'pen' ? 0.6 + avg * 0.8 : 1);
};

/** indices of the strokes within `r` (page widths) of the point */
export const strokesNear = (strokes: InkStroke[], x: number, y: number, ratio: number, r = 0.012) => strokesHit(strokes, [x, y], [x, y], ratio, r);

export const ERASER_R = 0.008;
const HOLD_MS = 550;
const TIDY_MS = 1100;
/** pen strokes join the page when nothing was drawn for this long */
const LAND_MS = 1200;
const WET_MAX = 250;

/** a name for each stroke, so removing one leaves the others on the page alone */
const names = new WeakMap<InkStroke, number>();
let nextName = 1;
const nameOf = (s: InkStroke) => names.get(s) ?? (names.set(s, nextName), nextName++);
/** `s` takes the place of `old` (moved a little by an animation) */
const sameName = (s: InkStroke, old: InkStroke) => (names.set(s, nameOf(old)), s);

/** one stroke as SVG elements, the way lib/inkRender.ts describes it (a stroke never changes in place, so it is drawn once) */
export const InkPaths = memo(function InkPaths({ s, ratio, live = false, className = '', shade }: { s: InkStroke; ratio: number; live?: boolean; className?: string; shade?: (color: string) => string }) {
  const ps = inkPaths(s, ratio, live).map((p) => (shade && !p.blend ? { ...p, color: shade(p.color) } : p));
  return (
    <>
      {ps.map((p: InkPath, k) => (
        <path
          key={k}
          d={p.d}
          className={`stroke ${s.tool} ${className}`}
          strokeWidth={p.width}
          strokeLinecap={p.cap}
          strokeLinejoin="round"
          // inline, so the older `.stroke` rules (fill: none) can't override them
          style={{ fill: p.mode === 'fill' ? p.color : 'none', stroke: p.mode === 'stroke' ? p.color : 'none', opacity: p.opacity, ...(p.blend ? { mixBlendMode: p.blend } : {}) }}
          filter={p.grain ? 'url(#ink-grain)' : undefined}
        />
      ))}
    </>
  );
});

type Gesture =
  | { kind: 'draw'; id: number; stroke: InkStroke; stab: Stabilizer; press: PenPressure; last: [number, number, number]; anchor: Pt; snapped: boolean; pen: boolean; fit?: ShapeFit }
  | { kind: 'shape'; id: number; stroke: InkStroke; from: Pt; auto: boolean; at?: Pt }
  | { kind: 'erase'; id: number; prev: Pt; work: InkStroke[]; changed: boolean }
  | { kind: 'lasso'; id: number; poly: Pt[] }
  | { kind: 'laser'; id: number; trail: Trail };

interface Trail {
  pts: [number, number, number][];
  end?: number;
}

export function InkSurface({
  strokes,
  ratio,
  tool,
  color,
  size = 1,
  opts = {},
  onChange,
  onStroke,
  onErase,
  onLasso,
  onGestureEnd,
  selected,
  preview,
  className = '',
  shade,
}: {
  strokes: InkStroke[];
  ratio: number;
  /** 'none' = select / scroll mode: only a pen draws (with the pen, in `color`) */
  tool: InkTool;
  color: string;
  /** width multiplier */
  size?: number;
  opts?: InkOptions;
  /** the whole new list of strokes (notebooks); without it `onStroke` / `onErase` are used */
  onChange?: (next: InkStroke[]) => void;
  /** how a colour is shown here (dark PDF pages); strokes are saved as drawn */
  shade?: (color: string) => string;
  onStroke?: (s: InkStroke) => void;
  onErase?: (indices: number[]) => void;
  /** a finished lasso loop in page coordinates ([] = a tap: clear the selection) */
  onLasso?: (poly: Pt[]) => void;
  /** a drawing / erasing gesture ended (auto-deselect of the eraser) */
  onGestureEnd?: (tool: InkTool) => void;
  /** indices of selected strokes (drawn with a glow) */
  selected?: Set<number>;
  /** live move / scale / rotate of the selected strokes, in page widths (y × ratio) */
  preview?: Mat | null;
  className?: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const live = useRef<LiveInk | null>(null);
  /** a finished stroke is on its way into the page: the canvas is cleared together with it */
  const landing = useRef(0);
  /** finished strokes that are still on the canvas, `unseen` = the last one hasn't come back in `strokes` yet */
  const wet = useRef<{ list: InkStroke[]; unseen: InkStroke | null; timer: number; w: number }>({ list: [], unseen: null, timer: 0, w: 0 });
  const drying = useRef(false);
  const [, again] = useState(0);
  const land = useRef(() => {
    window.clearTimeout(wet.current.timer);
    if (!wet.current.list.length) return;
    wet.current.list = [];
    drying.current = true;
    again((n) => n + 1);
  }).current;
  const [work, setWork] = useState<InkStroke[] | null>(null);
  const [lasso, setLasso] = useState<Pt[] | null>(null);
  const [ring, setRing] = useState<Pt | null>(null);
  const [lasers, setLasers] = useState<Trail[]>([]);
  const seen = usePencilSeen();
  const props = useRef({ strokes, ratio, tool, color, size, opts, onChange, onStroke, onErase, onLasso, onGestureEnd, shade });
  props.current = { strokes, ratio, tool, color, size, opts, onChange, onStroke, onErase, onLasso, onGestureEnd, shade };
  const anim = useRef<{ raf: number; to: InkStroke[] } | null>(null);
  const tidy = useRef<{ pending: InkStroke[]; timer: number }>({ pending: [], timer: 0 });
  const trails = useRef<Trail[]>([]);
  /** the "stay" laser: when the pen last lifted (null while it is down) */
  const lift = useRef<number | null>(null);

  useEffect(() => {
    const host = svg.current?.parentElement;
    if (!host || !layer.current) return;
    let g: Gesture | null = null;
    let byPen = false;
    let holdTimer = 0;
    const ink = (live.current = new LiveInk(layer.current, land));
    const show = (s: InkStroke) => ink.draw(s, props.current.ratio, props.current.shade);
    /** the stroke as it would be if the pen lifted now: it reaches the pen's tip. Strong smoothing trails on purpose */
    const showPen = () => {
      if (!g || g.kind !== 'draw') return;
      const s = g.stroke;
      show((props.current.opts.smoothing ?? 0) <= 0.5 ? { ...s, pts: [...s.pts, ...g.stab.finish(...g.last)] } : s);
    };

    // where the page is; measured once per event, a stroke has up to four points per frame
    let r = host.getBoundingClientRect();
    const measure = () => void (r = host.getBoundingClientRect());
    const pc = (e: PointerEvent): [number, number, number] => {
      return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e.pointerType === 'pen' ? e.pressure : 0.5];
    };
    const commit = (next: InkStroke[], added?: InkStroke, removed?: number[]) => {
      const p = props.current;
      if (p.onChange) p.onChange(next);
      else if (added) p.onStroke?.(added);
      else if (removed?.length) p.onErase?.(removed);
    };
    const drawsWith = (e: PointerEvent): InkTool | null => {
      const { tool: t, opts: o } = props.current;
      if (e.pointerType === 'pen') {
        notePencil();
        if (e.buttons & 32 || e.button === 5) return 'eraser'; // a pen's eraser end
        if (t === 'none' && o.penDraws === false) return null;
        return t === 'none' ? 'pen' : t;
      }
      if (t === 'none') return null;
      if (e.pointerType === 'touch') {
        if (o.fingerDraws === false) return null;
        if (o.fingerDraws === undefined && pencilSeen) return null;
      }
      return t;
    };
    const eraserR = () => ERASER_R * (props.current.opts.eraser?.size ?? 1);

    /* finish a running tidy animation at once (a new stroke starts) */
    const settleTidy = () => {
      window.clearTimeout(tidy.current.timer);
      if (anim.current) {
        cancelAnimationFrame(anim.current.raf);
        const to = anim.current.to;
        anim.current = null;
        setWork(null);
        commit(to);
      }
    };
    const runTidy = () => {
      const p = props.current;
      const pending = tidy.current.pending;
      tidy.current.pending = [];
      const idx = pending.map((s) => p.strokes.indexOf(s)).filter((i) => i >= 0);
      // not while drawing, and not under a lasso selection that is being made
      if (!idx.length || g || p.tool === 'lasso') return;
      const next = tidyWords(p.strokes, idx, p.ratio, { lines: p.opts.template ? ruledLines(p.opts.template, p.ratio) : undefined });
      if (!next) return;
      const from = p.strokes;
      next.forEach((s, i) => s !== from[i] && sameName(s, from[i]));
      const t0 = performance.now();
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / 260);
        const e = 1 - (1 - k) ** 3;
        if (k >= 1) {
          anim.current = null;
          setWork(null);
          commit(next);
          return;
        }
        setWork(
          from.map((s, i) =>
            next[i] === s ? s : sameName({ ...next[i], pts: next[i].pts.map((q, j) => [s.pts[j][0] + (q[0] - s.pts[j][0]) * e, s.pts[j][1] + (q[1] - s.pts[j][1]) * e, q[2]] as [number, number, number]) }, s),
          ),
        );
        anim.current = { raf: requestAnimationFrame(step), to: next };
      };
      anim.current = { raf: requestAnimationFrame(step), to: next };
    };

    const snapHeld = () => {
      if (!g || g.kind !== 'draw' || g.snapped || !g.pen) return;
      const r = props.current.ratio;
      const pts = g.stroke.pts.map(([x, y]) => [x, y * r] as Pt);
      let len = 0;
      for (let k = 1; k < pts.length; k++) len += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
      if (len < 0.03) return;
      const fit = recognizeShape(pts, { basic: true });
      if (!fit) return;
      g.snapped = true;
      g.fit = fit;
      g.stroke = { ...g.stroke, pen: 'fineliner', shape: fit.kind, pts: toStrokePts(even() ? evenShape(fit.kind, fit.pts) : fit.pts, r) };
      show(g.stroke);
    };

    /*
     * Fingers resting on the page while the Pencil draws (GoodNotes / Apple Notes): two of them make a held shape
     * even — an oval a circle, a rectangle a square. They never scroll, zoom or count as a tap meanwhile.
     */
    const fingers = new Set<number>();
    /** the Mac's version of the two fingers: space pressed while a shape is held */
    let spaceEven = false;
    const even = () => fingers.size >= 2 || spaceEven;
    const evenUp = () => {
      if (!g || g.kind !== 'draw' || !g.snapped || !g.fit) return;
      g.stroke = { ...g.stroke, pts: toStrokePts(evenShape(g.fit.kind, g.fit.pts), props.current.ratio) };
      show(g.stroke);
    };
    const fingerDown = (e: PointerEvent) => {
      if (!g || e.pointerType !== 'touch' || e.pointerId === g.id || (g.kind !== 'draw' && g.kind !== 'shape')) return false;
      e.preventDefault();
      e.stopPropagation();
      fingers.add(e.pointerId);
      if (fingers.size >= 2) evenUp();
      return true;
    };
    const keyDown = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !g || (g.kind !== 'draw' && g.kind !== 'shape')) return;
      // while drawing, space never scrolls or presses a button
      e.preventDefault();
      if (e.repeat) return;
      spaceEven = true;
      if (g.kind === 'draw') evenUp();
      else if (!g.auto && g.at) {
        // the dragged shape, even, from where the pointer is now
        g.stroke = { ...g.stroke, pts: toStrokePts(shapeFromDrag(g.stroke.shape!, g.from, g.at, true), props.current.ratio) };
        show(g.stroke);
      }
    };
    const fingerUp = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return false;
      return true;
    };
    const down = (e: PointerEvent) => {
      if (fingerDown(e)) return;
      if (g || (e.pointerType === 'mouse' && e.button !== 0)) return;
      // selection frames, handles and bars on the page take their own pointer
      if ((e.target as Element | null)?.closest?.('[data-ink-ignore]')) return;
      // a comment's pin (components/Pins.tsx) is clicked and dragged with mouse and finger; the Pencil writes over it
      if (e.pointerType !== 'pen' && (e.target as Element | null)?.closest?.('[data-pin]')) return;
      const t = drawsWith(e);
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      host.setPointerCapture?.(e.pointerId);
      byPen = e.pointerType === 'pen';
      measure();
      // a finger that erases can still turn into a two-finger pinch, one that draws can't
      if (byPen || t === 'pen' || t === 'marker' || t === 'shape') penStart(host, byPen);
      settleTidy();
      if (t === 'pen' || t === 'marker' || t === 'shape') {
        window.clearTimeout(landing.current);
        landing.current = 0;
        // the highlighter mixes with what is below it, the pencil has its grain: they draw on the finished page
        window.clearTimeout(wet.current.timer);
        if (t === 'marker' || props.current.opts.pen === 'pencil') land();
        ink.begin(host, props.current.ratio, !!props.current.shade);
      } else land();
      // a toolbar button keeps the focus otherwise, and a key (Space for even shapes) would show its focus ring
      const fe = document.activeElement as HTMLElement | null;
      if (fe && fe !== document.body && fe.matches('button, [role="button"]')) fe.blur();
      const p = props.current;
      const pt = pc(e);
      if (t === 'eraser') {
        g = { kind: 'erase', id: e.pointerId, prev: [pt[0], pt[1]], work: p.strokes, changed: false };
        setRing([pt[0], pt[1]]);
        eraseTo(e);
      } else if (t === 'lasso') {
        g = { kind: 'lasso', id: e.pointerId, poly: [[pt[0], pt[1]]] };
        setLasso(g.poly);
      } else if (t === 'laser') {
        const trail: Trail = { pts: [[pt[0], pt[1], performance.now()]] };
        // a new stroke of the "stay" laser brings back what is fading; a dot starts fresh
        lift.current = null;
        trails.current = [...(p.opts.laserMode === 'dot' ? [] : trails.current), trail];
        g = { kind: 'laser', id: e.pointerId, trail };
        tick();
      } else if (t === 'shape') {
        const kind = p.opts.shape ?? 'auto';
        const stroke: InkStroke = { tool: 'pen', pen: 'fineliner', color: p.color, width: baseWidth('pen', 'fineliner', p.size), pts: [[pt[0], pt[1], 0.5]], t: Date.now() };
        if (kind !== 'auto') {
          stroke.shape = kind;
          if (p.opts.shapeFill) stroke.fill = true;
        }
        g = { kind: 'shape', id: e.pointerId, stroke, from: [pt[0], pt[1] * p.ratio], auto: kind === 'auto' };
        show(stroke);
      } else {
        const tl = t as 'pen' | 'marker';
        const pen = tl === 'pen' ? (p.opts.pen ?? 'ballpoint') : undefined;
        const stab = new Stabilizer(p.opts.smoothing ?? 0);
        const press = new PenPressure();
        pt[2] = press.next(pt[2]).p;
        const first = stab.push(pt[0], pt[1], pt[2], e.timeStamp);
        const stroke: InkStroke = { tool: tl, color: p.color, width: baseWidth(tl, pen, p.size), pts: [first], ...(pen ? { pen } : {}), t: Date.now() };
        g = { kind: 'draw', id: e.pointerId, stroke, stab, press, last: pt, anchor: [pt[0], pt[1]], snapped: false, pen: tl === 'pen' };
        show(stroke);
        if (p.opts.holdToShape && tl === 'pen') {
          window.clearTimeout(holdTimer);
          holdTimer = window.setTimeout(snapHeld, HOLD_MS);
        }
      }
    };

    let eraseRaf = 0;
    const eraseTo = (e: PointerEvent) => {
      if (!g || g.kind !== 'erase') return;
      const p = props.current;
      const [x, y] = pc(e);
      const er = p.opts.eraser;
      const segment = er?.mode === 'segment' && !!p.onChange;
      if (segment) {
        const next = eraseSegments(g.work, g.prev, [x, y], p.ratio, eraserR(), er?.markerOnly);
        if (next) (g.work = next), (g.changed = true);
      } else {
        const hit = strokesHit(g.work, g.prev, [x, y], p.ratio, eraserR(), er?.markerOnly);
        if (hit.length) {
          const drop = new Set(hit);
          g.work = g.work.filter((_, i) => !drop.has(i));
          g.changed = true;
        }
      }
      g.prev = [x, y];
      // shown once per frame, however many samples it had
      eraseRaf ||= requestAnimationFrame(() => {
        eraseRaf = 0;
        if (!g || g.kind !== 'erase') return;
        if (g.changed) setWork(g.work);
        setRing(g.prev);
      });
    };

    const move = (e: PointerEvent) => {
      const p = props.current;
      measure();
      if (!g) {
        // the eraser's ring follows a hovering Pencil or the mouse
        if (p.tool === 'eraser' && (e.pointerType !== 'touch' || p.opts.fingerDraws)) {
          const [x, y] = pc(e);
          setRing([x, y]);
        }
        return;
      }
      if (e.pointerId !== g.id) return;
      e.preventDefault();
      if (g.kind === 'erase') return eraseTo(e);
      const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
      const list = events.length ? events : [e];
      if (g.kind === 'lasso') {
        for (const ev of list) {
          const [x, y] = pc(ev);
          const l = g.poly[g.poly.length - 1];
          if (Math.hypot(x - l[0], (y - l[1]) * p.ratio) > 0.002) g.poly.push([x, y]);
        }
        setLasso([...g.poly]);
        return;
      }
      if (g.kind === 'laser') {
        for (const ev of list) {
          const [x, y] = pc(ev);
          g.trail.pts.push([x, y, performance.now()]);
        }
        return;
      }
      if (g.kind === 'shape') {
        const [x, y] = pc(e);
        if (g.auto) {
          g.stroke = { ...g.stroke, pts: [...g.stroke.pts, [x, y, 0.5]] };
        } else {
          g.at = [x, y * p.ratio];
          const pts = shapeFromDrag(g.stroke.shape!, g.from, g.at, e.shiftKey || even());
          g.stroke = { ...g.stroke, pts: toStrokePts(pts, p.ratio) };
        }
        show(g.stroke);
        return;
      }
      // draw
      if (g.snapped) return;
      const s = g.stroke;
      let added = false;
      for (const ev of list) {
        const raw = pc(ev);
        const at = g.press.next(raw[2]);
        raw[2] = at.p;
        if (at.first) {
          for (const q of s.pts) q[2] = at.p;
          g.stab.pressure(at.p);
        }
        g.last = raw;
        const q = g.stab.push(raw[0], raw[1], raw[2], ev.timeStamp);
        const last = s.pts[s.pts.length - 1];
        if (Math.hypot(q[0] - last[0], (q[1] - last[1]) * p.ratio) < 0.0006) continue;
        s.pts.push(q);
        added = true;
        // a resting Pencil still jitters: only a real move (≈ 3 px) restarts the hold-to-shape timer
        if (Math.hypot(raw[0] - g.anchor[0], (raw[1] - g.anchor[1]) * p.ratio) > 0.004) {
          g.anchor = [raw[0], raw[1]];
          if (p.opts.holdToShape && g.pen) {
            window.clearTimeout(holdTimer);
            holdTimer = window.setTimeout(snapHeld, HOLD_MS);
          }
        }
      }
      if (added) showPen();
    };

    const up = (e: PointerEvent) => {
      if (fingerUp(e)) return;
      if (!g || e.pointerId !== g.id) return;
      window.clearTimeout(holdTimer);
      const cur = g;
      g = null;
      penEnd();
      spaceEven = false;
      const p = props.current;
      if (cur.kind === 'erase') {
        setWork(null);
        if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') setRing(null);
        if (cur.changed) {
          if (p.onChange) commit(cur.work);
          else {
            const keep = new Set(cur.work);
            commit(cur.work, undefined, p.strokes.map((s, i) => (keep.has(s) ? -1 : i)).filter((i) => i >= 0));
          }
        }
        p.onGestureEnd?.('eraser');
        return;
      }
      if (cur.kind === 'lasso') {
        setLasso(null);
        const poly = cur.poly;
        let len = 0;
        for (let k = 1; k < poly.length; k++) len += Math.hypot(poly[k][0] - poly[k - 1][0], (poly[k][1] - poly[k - 1][1]) * p.ratio);
        p.onLasso?.(len < 0.02 ? [] : poly);
        return;
      }
      if (cur.kind === 'laser') {
        cur.trail.end = performance.now();
        lift.current = cur.trail.end;
        return;
      }
      // the canvas goes when the page shows the stroke (below), or right away when there is none
      landing.current = window.setTimeout(() => ink.clear(), 120);
      let s = cur.stroke;
      if (cur.kind === 'shape') {
        if (cur.auto) {
          const fit = recognizeShape(s.pts.map(([x, y]) => [x, y * p.ratio] as Pt));
          if (fit) s = { ...s, shape: fit.kind, pts: toStrokePts(even() ? evenShape(fit.kind, fit.pts) : fit.pts, p.ratio), ...(p.opts.shapeFill && fit.kind !== 'line' && fit.kind !== 'arrow' ? { fill: true } : {}) };
          else s = { ...s, pen: p.opts.pen ?? 'ballpoint' };
        }
        if (s.pts.length < 2) return ink.clear();
      } else if (!cur.snapped) {
        // catch up with the pen, then a dot if it never moved
        s.pts.push(...cur.stab.finish(cur.last[0], cur.last[1], cur.last[2]));
        if (cur.pen && e.pointerType === 'pen') s = { ...s, pts: trimLift(s.pts, s.width, p.ratio) };
        if (s.pts.length === 1) s = { ...s, pts: [s.pts[0], [s.pts[0][0] + 0.0004, s.pts[0][1] + 0.0004, s.pts[0][2]]] };
      }
      s = roundStroke(s);
      // the next letter may come right away: this one stays on the canvas, the page takes it in a pause
      const w = wet.current;
      if (s.tool === 'pen' && s.pen !== 'pencil' && w.list.length < WET_MAX && ink.keep(s, p.ratio, p.shade)) {
        window.clearTimeout(landing.current);
        landing.current = 0;
        w.list = [...w.list, s];
        w.unseen = s;
        w.w = host.offsetWidth;
        window.clearTimeout(w.timer);
        w.timer = window.setTimeout(land, LAND_MS);
      } else land();
      commit([...p.strokes, s], s);
      p.onGestureEnd?.(cur.kind === 'shape' ? 'shape' : s.tool);
      if (p.opts.tidy && cur.kind === 'draw' && s.tool === 'pen' && !s.shape) {
        tidy.current.pending.push(s);
        window.clearTimeout(tidy.current.timer);
        tidy.current.timer = window.setTimeout(runTidy, TIDY_MS);
      }
    };

    /* the laser fades by mode: "trail" points older than 0.45 s drop off and a finished trail fades in 0.6 s; "dot"
       keeps only the tip, fading in 0.25 s after the lift; "stay" keeps everything until LASER_HOLD after the last lift */
    let raf = 0;
    const tick = () => {
      if (raf) return;
      const loop = () => {
        const now = performance.now();
        const mode = props.current.opts.laserMode ?? 'trail';
        if (mode === 'stay') {
          if (lift.current !== null && now - lift.current > LASER_HOLD + LASER_FADE) trails.current = [];
        } else if (mode === 'dot') {
          trails.current = trails.current.map((t) => (t.pts.length > 1 ? { ...t, pts: t.pts.slice(-1) } : t)).filter((t) => !t.end || now - t.end < 250);
        } else {
          trails.current = trails.current
            .map((t) => ({ ...t, pts: t.end ? t.pts : t.pts.filter((q, i) => i >= t.pts.length - 2 || now - q[2] < 450) }))
            .filter((t) => !t.end || now - t.end < 600);
        }
        if (g?.kind === 'laser') {
          const cur = trails.current.find((t) => t.end === undefined);
          if (cur) g.trail = cur;
        }
        setLasers(trails.current.map((t) => ({ ...t })));
        raf = trails.current.length ? requestAnimationFrame(loop) : 0;
      };
      raf = requestAnimationFrame(loop);
    };

    const leave = (e: PointerEvent) => {
      if (!g && e.pointerType !== 'touch') setRing(null);
    };
    // the Pencil must neither scroll the page nor select text; a drawing finger neither
    const touch = (e: TouchEvent) => {
      const stylus = Array.from(e.changedTouches).some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus') && !(e.target as Element | null)?.closest?.('[data-ink-ignore]');
      // …and fingers resting on the page while the Pencil works on it neither (they can make a held shape even)
      if (stylus || (g && e.touches.length === 1) || (g && (byPen || g.kind === 'draw' || g.kind === 'shape') && e.touches.length > 1)) e.preventDefault();
    };
    const unguard = guardPen();
    window.addEventListener('keydown', keyDown, true);
    host.addEventListener('pointerdown', down, true);
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerup', up);
    host.addEventListener('pointercancel', up);
    host.addEventListener('pointerleave', leave);
    host.addEventListener('touchstart', touch, { passive: false });
    host.addEventListener('touchmove', touch, { passive: false });
    return () => {
      if (g) penEnd();
      window.clearTimeout(landing.current);
      window.clearTimeout(wet.current.timer);
      wet.current.list = [];
      cancelAnimationFrame(eraseRaf);
      ink.clear();
      ink.dry();
      unguard();
      window.clearTimeout(holdTimer);
      window.clearTimeout(tidy.current.timer);
      if (raf) cancelAnimationFrame(raf);
      if (anim.current) cancelAnimationFrame(anim.current.raf);
      window.removeEventListener('keydown', keyDown, true);
      host.removeEventListener('pointerdown', down, true);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerup', up);
      host.removeEventListener('pointercancel', up);
      host.removeEventListener('pointerleave', leave);
      host.removeEventListener('touchstart', touch);
      host.removeEventListener('touchmove', touch);
    };
  }, []);

  // fingers draw (no scrolling) only while a drawing tool is picked and fingers may draw
  const fingers = opts.fingerDraws ?? !seen;
  useEffect(() => {
    const host = svg.current?.parentElement;
    if (host) host.style.touchAction = tool !== 'none' && fingers ? 'none' : '';
  }, [tool, fingers]);
  useEffect(() => {
    if (tool !== 'eraser') setRing(null);
  }, [tool]);

  // without the strokes that are still on the canvas; when the list changed in any other way (undo, sync), all of it
  const dry = useRef<InkStroke[]>([]);
  const waiting = (() => {
    const w = wet.current;
    if (!w.list.length || work || selected?.size) return 0;
    const tail = (n: number) => n <= strokes.length && w.list.slice(0, n).every((s, i) => strokes[strokes.length - n + i] === s);
    const n = w.list.length;
    if (tail(n)) return (w.unseen = null), n;
    return w.unseen && tail(n - 1) ? n - 1 : -1;
  })();
  let shown = work ?? strokes;
  if (waiting > 0) {
    const rest = strokes.slice(0, strokes.length - waiting);
    shown = rest.length === dry.current.length && rest.every((s, i) => s === dry.current[i]) ? dry.current : (dry.current = rest);
  }
  useLayoutEffect(() => {
    const w = wet.current;
    if (drying.current) {
      drying.current = false;
      live.current?.dry();
    } else if (w.list.length && !w.unseen && (waiting <= 0 || svg.current?.parentElement?.offsetWidth !== w.w)) {
      // no longer what the canvas shows, or the page has another size
      land();
    } else if (w.list.length && waiting < 0) land();
  });
  useEffect(() => land(), [tool, land]);
  useLayoutEffect(() => {
    if (!landing.current) return;
    window.clearTimeout(landing.current);
    landing.current = 0;
    live.current?.clear();
  }, [shown]);
  const paths = useMemo(
    () => <g>{shown.map((s, i) => (selected?.has(i) && preview ? null : <InkPaths key={nameOf(s)} s={s} ratio={ratio} shade={shade} className={selected?.has(i) ? 'ink-sel' : ''} />))}</g>,
    [shown, ratio, selected, preview, shade],
  );
  const vb = (m: Mat) => `matrix(${m[0]} ${m[1]} ${m[2]} ${m[3]} ${m[4] * 1000} ${m[5] * 1000})`;
  const er = ERASER_R * (opts.eraser?.size ?? 1) * 1000;
  const top = lasso || lasers.length || (ring && tool === 'eraser');
  return (
    <>
    <svg ref={svg} data-pen={tool !== 'none' ? '' : undefined} className={`ink-layer ink-surface ${className}`} viewBox={`0 0 1000 ${1000 * ratio}`} preserveAspectRatio="none" aria-hidden>
      <defs>
        <filter id="ink-grain" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="1" seed="3" result="n" />
          <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.6 1.45" result="a" />
          <feComposite in="SourceGraphic" in2="a" operator="in" />
        </filter>
        <filter id="ink-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="5" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {paths}
      {preview && selected && (
        <g transform={vb(preview)}>
          {shown.map((s, i) => (selected.has(i) ? <InkPaths key={i} s={s} ratio={ratio} shade={shade} className="ink-sel" /> : null))}
        </g>
      )}
    </svg>
    <div ref={layer} className="ink-live" aria-hidden />
    {top && (
    <svg className="ink-top" viewBox={`0 0 1000 ${1000 * ratio}`} preserveAspectRatio="none" aria-hidden>
      {lasso && lasso.length > 1 && (
        <path className="ink-lasso" d={lasso.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * 1000).toFixed(1)} ${(y * 1000 * ratio).toFixed(1)}`).join('')} />
      )}
      {lasers.map((t, k) => {
        if (!t.pts.length) return null;
        const mode = opts.laserMode ?? 'trail';
        const now = performance.now();
        const fade =
          mode === 'stay'
            ? lift.current === null
              ? 1
              : Math.max(0, Math.min(1, 1 - (now - lift.current - LASER_HOLD) / LASER_FADE))
            : t.end
              ? Math.max(0, 1 - (now - t.end) / (mode === 'dot' ? 250 : 600))
              : 1;
        const d = t.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * 1000).toFixed(1)} ${(y * 1000 * ratio).toFixed(1)}`).join('');
        const [hx, hy] = t.pts[t.pts.length - 1];
        const c = opts.laserColor ?? '#ff3b30';
        // the tip only on the line being drawn (or the last one), not on every finished line of a "stay" laser
        const tip = mode !== 'stay' || !t.end || k === lasers.length - 1;
        return (
          <g key={k} opacity={fade} filter="url(#ink-glow)">
            {mode !== 'dot' && t.pts.length > 1 && <path d={d} className="ink-laser" stroke={c} />}
            {mode !== 'dot' && t.pts.length > 1 && <path d={d} className="ink-laser-core" />}
            {tip && <circle cx={hx * 1000} cy={hy * 1000 * ratio} r={mode === 'dot' ? 7 : 5} fill={c} />}
            {tip && mode === 'dot' && <circle cx={hx * 1000} cy={hy * 1000 * ratio} r={2.6} fill="#fff" opacity={0.85} />}
          </g>
        );
      })}
      {ring && tool === 'eraser' && <circle className="ink-ring" cx={ring[0] * 1000} cy={ring[1] * 1000 * ratio} r={er} />}
    </svg>
    )}
    </>
  );
}
