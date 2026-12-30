/*
 * How a stroke looks (pure, no DOM): pens are filled, pressure-shaped outlines (perfect-freehand), the highlighter and
 * shapes are plain strokes. Used by InkSurface on screen and by the notebook export, so both look the same.
 * Coordinates: a stroke's points are page coordinates (x 0..1 of the width, y 0..1 of the height); the paths here are in
 * a viewBox of 1000 × 1000·ratio (ratio = height / width).
 */
import { getStroke, type StrokeOptions } from 'perfect-freehand';
import type { InkStroke, PenType } from '../types';

export interface InkPath {
  /** SVG path data in the 1000 × 1000·ratio viewBox */
  d: string;
  /** 'fill' = an outline to fill, 'stroke' = a centre line drawn `width` wide */
  mode: 'fill' | 'stroke';
  color: string;
  width?: number;
  opacity: number;
  blend?: 'multiply';
  cap?: 'round' | 'butt';
  /** the pencil's paper grain (screen only: an SVG filter, `#ink-grain`) */
  grain?: boolean;
}

export const PEN_TYPES: { id: PenType; label: string; hint: string }[] = [
  { id: 'fountain', label: 'Fountain pen', hint: 'Pressure shapes the line, soft tapered ends' },
  { id: 'ballpoint', label: 'Ballpoint', hint: 'Even line with a little pressure' },
  { id: 'fineliner', label: 'Fineliner', hint: 'Exactly the same width everywhere' },
  { id: 'brush', label: 'Brush pen', hint: 'Thin to bold, long tapers — lettering' },
  { id: 'pencil', label: 'Pencil', hint: 'Grainy graphite, light pressure is light' },
];

/** base width of a stroke for a size multiplier (page widths) */
export const baseWidth = (tool: 'pen' | 'marker', pen: PenType | undefined, size: number) =>
  (tool === 'marker' ? 0.018 : pen === 'brush' ? 0.0042 : pen === 'pencil' ? 0.0026 : 0.0028) * size;

const easeOut = (t: number) => Math.sin((Math.max(0, Math.min(1, t)) * Math.PI) / 2);

function penOptions(s: InkStroke, size: number, simulate: boolean): StrokeOptions {
  const pen = s.pen ?? 'ballpoint';
  const cs = s.cut === true || s.cut === 'start';
  const ce = s.cut === true || s.cut === 'end';
  const base: StrokeOptions = { size, smoothing: 0.62, streamline: 0.32, simulatePressure: simulate, easing: easeOut, last: true };
  switch (pen) {
    case 'fountain':
      return { ...base, thinning: 0.62, start: { taper: cs ? 0 : size * 2.5, cap: true }, end: { taper: ce ? 0 : size * 3.5, cap: true } };
    case 'brush':
      return { ...base, thinning: 0.86, smoothing: 0.7, start: { taper: cs ? 0 : size * 5 }, end: { taper: ce ? 0 : size * 7 } };
    case 'pencil':
      return { ...base, thinning: 0.4, smoothing: 0.5, start: { taper: cs ? 0 : size * 1.5 }, end: { taper: ce ? 0 : size * 1.5 } };
    default:
      return base; // ballpoint and fineliner: evenLine
  }
}

/**
 * The ballpoint's input, calmed: points closer than a third of the line width are dropped (240 Hz Pencil samples are
 * denser than the line is wide, which makes the outline zigzag), pressure is averaged over a few samples and the
 * centre line gets one light smoothing pass. The first and last points stay.
 */
export function steadyPts(pts: number[][], size: number): number[][] {
  if (pts.length < 3) return pts;
  const min = size * 0.33;
  const kept: number[][] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const l = kept[kept.length - 1];
    if (Math.hypot(pts[i][0] - l[0], pts[i][1] - l[1]) >= min) kept.push(pts[i]);
  }
  const last = pts[pts.length - 1];
  const l = kept[kept.length - 1];
  if (kept.length > 1 && Math.hypot(last[0] - l[0], last[1] - l[1]) < min * 0.5) kept[kept.length - 1] = last;
  else kept.push(last);
  const n = kept.length;
  return kept.map((q, i) => {
    let ps = 0, c = 0;
    for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) (ps += kept[j][2] ?? 0.5), c++;
    const p = ps / c;
    if (i === 0 || i === n - 1) return [q[0], q[1], p];
    const a = kept[i - 1], b = kept[i + 1];
    return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4, p];
  });
}

/** a dot (a tap, or a stroke no longer than it is wide): a round one, a little bigger than the line is wide. Only once the pen has lifted */
export function dotOutline(pts: number[][], size: number, pen: PenType | undefined): number[][] | null {
  if (!pts.length) return null;
  let cx = 0, cy = 0;
  for (const q of pts) (cx += q[0]), (cy += q[1]);
  (cx /= pts.length), (cy /= pts.length);
  let ext = 0;
  for (const q of pts) ext = Math.max(ext, Math.hypot(q[0] - cx, q[1] - cy));
  if (ext > size * 0.6) return null;
  const r = Math.max(ext + size * 0.5, size * (pen === 'fineliner' ? 0.62 : 0.84));
  return Array.from({ length: 16 }, (_, i) => [cx + Math.cos((i / 16) * Math.PI * 2) * r, cy + Math.sin((i / 16) * Math.PI * 2) * r]);
}

/** `k` = steps per unit: 100 for a page (a page zoomed to 400 % shows steps of a tenth as wobble), finer for thin lines on
 *  a big canvas (the PDF workspace) */
const fmt = (n: number, k = 100) => (Math.round(n * k) / k).toString();

/** a closed, smooth outline (quadratic curves through the midpoints) */
export function outlinePath(pts: number[][], k = 100): string {
  const n = pts.length;
  if (n < 3) return '';
  let d = `M${fmt(pts[0][0], k)} ${fmt(pts[0][1], k)}Q`;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    d += `${fmt(x0, k)} ${fmt(y0, k)} ${fmt((x0 + x1) / 2, k)} ${fmt((y0 + y1) / 2, k)} `;
  }
  return d + 'Z';
}

/** a centre line: straight segments (shapes) or smoothed through the midpoints (highlighter) */
export function linePath(pts: number[][], smooth: boolean, closed = false, k = 100): string {
  if (!pts.length) return '';
  if (!smooth || pts.length < 3) return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${fmt(x, k)} ${fmt(y, k)}`).join('') + (closed ? 'Z' : '');
  let d = `M${fmt(pts[0][0], k)} ${fmt(pts[0][1], k)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    d += `Q${fmt(x0, k)} ${fmt(y0, k)} ${fmt((x0 + x1) / 2, k)} ${fmt((y0 + y1) / 2, k)}`;
  }
  const [lx, ly] = pts[pts.length - 1];
  return d + `L${fmt(lx, k)} ${fmt(ly, k)}`;
}

const cache = new WeakMap<InkStroke, { ratio: number; out: InkPath[] }>();

/** the paths that draw a stroke, in order (cached per stroke object; pass `live` while it is being drawn) */
export function inkPaths(s: InkStroke, ratio: number, live = false): InkPath[] {
  if (!live) {
    const c = cache.get(s);
    if (c && c.ratio === ratio) return c.out;
  }
  const out = build(s, ratio, live);
  if (!live) cache.set(s, { ratio, out });
  return out;
}

function build(s: InkStroke, ratio: number, live: boolean): InkPath[] {
  const pts = s.pts.map(([x, y, p]) => [x * 1000, y * 1000 * ratio, p]);
  const w = s.width * 1000;
  const k = w < 1.5 ? 1000 : 100;
  if (s.tool === 'marker') return [{ d: linePath(pts, true, false, k), mode: 'stroke', color: s.color, width: w, opacity: 0.38, blend: 'multiply', cap: 'butt' }];
  if (s.shape) {
    const closed = s.shape !== 'line' && s.shape !== 'arrow';
    const out: InkPath[] = [];
    if (closed && s.fill) out.push({ d: linePath(pts, false, true), mode: 'fill', color: s.color, opacity: 0.2 });
    out.push({ d: linePath(pts, false, closed), mode: 'stroke', color: s.color, width: w * 1.1, opacity: 1, cap: 'round' });
    if (s.shape === 'arrow' && pts.length >= 2) out.push({ d: arrowHead(pts, w * 1.1), mode: 'stroke', color: s.color, width: w * 1.1, opacity: 1, cap: 'round' });
    return out;
  }
  const even = evenLine(s, pts, live, k);
  if (even) return [even];
  const outline = penOutline(s, pts, live);
  return [{ d: outlinePath(outline, k), mode: 'fill', color: s.color, opacity: s.pen === 'pencil' ? 0.85 : 1, grain: s.pen === 'pencil' }];
}

const isEven = (pen: PenType | undefined) => !pen || pen === 'ballpoint' || pen === 'fineliner';
/** how thick a pen presses for a size, half a line width */
const evenRadius = (pen: PenType, size: number, p: number) => (pen === 'fineliner' ? size / 2 : size * easeOut(0.5 - 0.14 * (0.5 - p)));

/**
 * Ballpoint and fineliner: the centre line drawn as wide as the pen (the ballpoint a little by its pressure). An outline
 * would get a thin neck where a short stroke turns, above all in the small hook a lifting pen leaves, so the line looked
 * broken with a dot behind it.
 */
function evenLine(s: InkStroke, pts: number[][], live: boolean, k: number): InkPath | null {
  const pen = s.pen ?? 'ballpoint';
  if (!isEven(pen) || !pts.length) return null;
  const size = s.width * 1000 * (pen === 'fineliner' ? 0.95 : 1.15);
  if (!live && dotOutline(pts, size, pen)) return null;
  let line = steadyPts(pts, size);
  const p = pts.reduce((a, q) => a + q[2], 0) / pts.length;
  line = line.map((q, i) => (i === 0 || i === line.length - 1 ? q : [(line[i - 1][0] + 2 * q[0] + line[i + 1][0]) / 4, (line[i - 1][1] + 2 * q[1] + line[i + 1][1]) / 4]));
  if (line.length === 1) line = [line[0], [line[0][0] + 0.02, line[0][1]]];
  return { d: linePath(line, true, false, k), mode: 'stroke', color: s.color, width: +(evenRadius(pen, size, p) * 2).toFixed(3), opacity: 1, cap: 'round' };
}

/** the outline of a pen stroke in the viewBox. While it is drawn it already ends exactly where the finished one will, so
 *  nothing moves when the pen lifts */
function penOutline(s: InkStroke, pts: number[][], live: boolean): number[][] {
  // pressure varies? then use it, else (mouse, finger) simulate it from the speed
  const p0 = s.pts[0]?.[2] ?? 0.5;
  const real = s.pts.some((q) => Math.abs(q[2] - p0) > 0.001);
  const pen = s.pen ?? 'ballpoint';
  const size = s.width * 1000 * (pen === 'fineliner' ? 0.95 : 1.15);
  // the pen just came down: as wide as the line that starts here, never the dot it may become
  if (live && pts.length === 1) {
    const o = penOptions(s, size, false);
    const r = size * (o.easing ?? ((t) => t))(0.5 - (o.thinning ?? 0) * (0.5 - pts[0][2])) * 0.6;
    return Array.from({ length: 16 }, (_, i) => [pts[0][0] + Math.cos((i / 16) * Math.PI * 2) * r, pts[0][1] + Math.sin((i / 16) * Math.PI * 2) * r]);
  }
  const outline = (live ? null : dotOutline(pts, size, pen)) ?? getStroke(pts, penOptions(s, size, !real));
  if (outline.length >= 3) return outline;
  const [x, y] = pts[0] ?? [0, 0];
  return Array.from({ length: 16 }, (_, i) => [x + Math.cos((i / 16) * Math.PI * 2) * size, y + Math.sin((i / 16) * Math.PI * 2) * size]);
}

/**
 * The stroke being drawn, straight onto a canvas whose units are the viewBox (lib/liveInk.ts). The same geometry as
 * `inkPaths`; the marker's blending and the pencil's grain are up to the caller.
 */
export function paintLive(ctx: CanvasRenderingContext2D, s: InkStroke, ratio: number, shade?: (color: string) => string, live = true) {
  const color = (c: string, blend?: string) => (shade && !blend ? shade(c) : c);
  ctx.lineJoin = 'round';
  if (s.tool === 'marker' || s.shape || isEven(s.pen)) {
    for (const p of inkPaths(s, ratio, live)) {
      const path = new Path2D(p.d);
      // the canvas as a whole is see-through for the highlighter
      ctx.globalAlpha = p.blend ? 1 : p.opacity;
      if (p.mode === 'fill') (ctx.fillStyle = color(p.color)), ctx.fill(path);
      else {
        ctx.strokeStyle = color(p.color, p.blend);
        ctx.lineWidth = p.width ?? 1;
        ctx.lineCap = p.cap ?? 'round';
        ctx.stroke(path);
      }
    }
    ctx.globalAlpha = 1;
    return;
  }
  const o = penOutline(s, s.pts.map(([x, y, p]) => [x * 1000, y * 1000 * ratio, p]), live);
  ctx.beginPath();
  ctx.moveTo(o[0][0], o[0][1]);
  for (let i = 0; i < o.length; i++) {
    const [x0, y0] = o[i];
    const [x1, y1] = o[(i + 1) % o.length];
    ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  ctx.closePath();
  ctx.fillStyle = color(s.color);
  ctx.globalAlpha = s.pen === 'pencil' ? 0.85 : 1;
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** the two short lines of an arrow head at the last point */
function arrowHead(pts: number[][], w: number): string {
  const [x1, y1] = pts[pts.length - 1];
  // direction from a point a little way back (the line may end in a tiny hook)
  let k = pts.length - 2;
  while (k > 0 && Math.hypot(x1 - pts[k][0], y1 - pts[k][1]) < 6) k--;
  const [x0, y0] = pts[Math.max(0, k)];
  const a = Math.atan2(y1 - y0, x1 - x0);
  const len = Math.min(Math.max(14, w * 6), Math.hypot(x1 - x0, y1 - y0) * 0.45 || 14);
  const l = [x1 - len * Math.cos(a - 0.5), y1 - len * Math.sin(a - 0.5)];
  const r = [x1 - len * Math.cos(a + 0.5), y1 - len * Math.sin(a + 0.5)];
  return `M${fmt(l[0])} ${fmt(l[1])}L${fmt(x1)} ${fmt(y1)}L${fmt(r[0])} ${fmt(r[1])}`;
}
