/*
 * How a stroke looks (pure, no DOM): pens are one filled outline along a calmed centre line (`fillLine`), the highlighter and
 * shapes are plain strokes. Used by InkSurface on screen and by the notebook export, so both look the same.
 * Coordinates: a stroke's points are page coordinates (x 0..1 of the width, y 0..1 of the height); the paths here are in
 * a viewBox of 1000 × 1000·ratio (ratio = height / width).
 */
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
  /** the centre line as straight pieces: canvases fill it (`fillLine`) instead of having `d` stroked */
  line?: number[][];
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

/** how a pen answers to pressure (`thin`, 0 = not at all) and how long its ends get thinner, in line widths */
const NIBS: Partial<Record<PenType, { thin: number; from: number; to: number }>> = {
  fountain: { thin: 0.62, from: 2.5, to: 3.5 },
  brush: { thin: 0.86, from: 5, to: 7 },
  pencil: { thin: 0.4, from: 1.5, to: 1.5 },
};

/**
 * The ballpoint's input, calmed: points closer than a third of the line width are dropped (240 Hz Pencil samples are
 * denser than the line is wide, which makes the outline zigzag), pressure is averaged over a few samples and the
 * centre line is smoothed without getting smaller (`eased`). The first and last points stay.
 */
export function steadyPts(all: number[][], size: number): number[][] {
  if (all.length < 3) return all;
  const pts = forward(all);
  const min = size * 0.33;
  const kept: number[][] = [pts[0]];
  let from = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const l = kept[kept.length - 1];
    if (Math.hypot(pts[i][0] - l[0], pts[i][1] - l[1]) < min) continue;
    // where the pen turned around in between: that point is the tip of a letter, it stays
    const dx = pts[i][0] - l[0], dy = pts[i][1] - l[1], d = Math.hypot(dx, dy) || 1;
    let far = size * 0.15, tip = 0;
    for (let j = from + 1; j < i; j++) {
      const x = pts[j][0] - l[0], y = pts[j][1] - l[1];
      const along = (x * dx + y * dy) / d;
      const off = Math.hypot(along < 0 ? along : along > d ? along - d : 0, (x * dy - y * dx) / d);
      if (off > far) (far = off), (tip = j);
    }
    if (tip) kept.push(pts[tip]);
    kept.push(pts[i]);
    from = i;
  }
  const last = pts[pts.length - 1];
  const l = kept[kept.length - 1];
  if (kept.length > 1 && Math.hypot(last[0] - l[0], last[1] - l[1]) < min * 0.5) kept[kept.length - 1] = last;
  else kept.push(last);
  const n = kept.length;
  let calm = kept;
  for (const by of [0.5, -0.53, 0.5, -0.53]) calm = calm.map((_, i) => eased(calm, i, by));
  return kept.map((_, i) => {
    let ps = 0, c = 0;
    for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) (ps += kept[j][2] ?? 0.5), c++;
    return [calm[i][0], calm[i][1], ps / c];
  });
}
/**
 * Without the steps back the iPad's Pencil makes: written fast, one sample in every few lies a little behind the one before,
 * then the line goes on (forward, back, forward within three samples, which no hand does). Drawn as they are, the line doubles
 * back on itself at each of them: gaps, beads, lines that pinch off. Such a pair becomes the point in its middle.
 */
export function forward(pts: number[][]): number[][] {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const n = out.length;
    const a = out[n - 2], b = out[n - 1], c = pts[i], d = pts[i + 1];
    if (a && d) {
      const x1 = b[0] - a[0], y1 = b[1] - a[1], x2 = c[0] - b[0], y2 = c[1] - b[1], x3 = d[0] - c[0], y3 = d[1] - c[1];
      if (x1 * x2 + y1 * y2 < 0 && x2 * x3 + y2 * y3 < 0 && x1 * x3 + y1 * y3 > 0 && Math.hypot(x2, y2) < Math.hypot(x1, y1) + Math.hypot(x3, y3)) {
        out[n - 1] = b.map((v, k) => (v + c[k]) / 2);
        continue;
      }
    }
    out.push(c);
  }
  return out;
}
/** point `i` moved towards the line between its neighbours (by half), or away from it again. One after the other they take the
 *  shake out of a line and leave its loops and tips as big as they were */
function eased(l: number[][], i: number, by: number): number[] {
  const q = l[i], a = l[i - 1], b = l[i + 1];
  if (!a || !b) return [q[0], q[1]];
  const da = Math.hypot(q[0] - a[0], q[1] - a[1]), db = Math.hypot(q[0] - b[0], q[1] - b[1]);
  const t = da / (da + db || 1);
  return [q[0] + (a[0] + (b[0] - a[0]) * t - q[0]) * by, q[1] + (a[1] + (b[1] - a[1]) * t - q[1]) * by];
}

/** a smooth curve along the points, through the middle of each piece, as [control, control, end]. The next point only changes
 *  its last piece, and it never swings out beside a turn */
function curveAlong(p: number[][]): number[][][] {
  const mid = (u: number[], v: number[], t: number) => u.map((a, k) => a + (v[k] - a) * t);
  const n = p.length;
  if (n < 3) return [[mid(p[0], p[1], 1 / 3), mid(p[0], p[1], 2 / 3), p[1]]];
  const out: number[][][] = [];
  let a = p[0];
  for (let i = 1; i < n - 1; i++) {
    const e = i === n - 2 ? p[n - 1] : mid(p[i], p[i + 1], 0.5);
    out.push([mid(a, p[i], 2 / 3), mid(e, p[i], 2 / 3), e]);
    a = e;
  }
  return out;
}
/** the curve as straight pieces no longer than `step`, at most 0.03 units beside it (a fifth of a pixel on a page zoomed to 400 %) */
function piecesOf(start: number[], curve: number[][][], step = Infinity): number[][] {
  const out = [start];
  let a = start;
  for (const [c, e, b] of curve) {
    const bend = Math.max(Math.hypot(a[0] - 2 * c[0] + e[0], a[1] - 2 * c[1] + e[1]), Math.hypot(c[0] - 2 * e[0] + b[0], c[1] - 2 * e[1] + b[1]));
    const n = Math.min(24, Math.max(1, Math.ceil(Math.sqrt((bend * 0.75) / 0.03)), Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)));
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      out.push(a.map((_, k) => u * u * u * a[k] + 3 * u * u * t * c[k] + 3 * u * t * t * e[k] + t * t * t * b[k]));
    }
    a = b;
  }
  return out;
}

/**
 * The outline of a line of even width with round ends, to fill. Canvases take it instead of `ctx.stroke`: where two pieces go on
 * almost straight, the iPad's now and then lays the round joint the wrong way, and a half disc is missing from the line.
 * Once around, the same way all along: where the line bends tighter than it is wide the inside goes over the bend's own point,
 * so no part of it can cancel another. A point may bring its own radius, [x, y, radius].
 */
export function fillLine(c: Pick<Path2D, 'moveTo' | 'lineTo' | 'closePath'>, line: number[][], width: number) {
  const pts: number[][] = [line[0]];
  for (const q of line) {
    const l = pts[pts.length - 1];
    if (Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.004) pts.push(q);
  }
  // the right side as it is walked, the left one backwards after it
  const right: number[] = [], left: number[] = [];
  const arc = (to: number[], q: number[], from: number, wide: number) => {
    const r = q[2] ?? width;
    const n = Math.max(1, Math.ceil(Math.abs(wide) / 0.16));
    for (let k = 0; k <= n; k++) to.push(q[0] + Math.cos(from + (wide * k) / n) * r, q[1] + Math.sin(from + (wide * k) / n) * r);
  };
  const H = Math.PI / 2;
  const last = pts.length - 1;
  const at = (i: number) => Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
  const far = (i: number) => Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  if (!last) arc(right, pts[0], 0, 2 * Math.PI);
  else {
    let was = at(0), d0 = far(0);
    arc(right, pts[0], was + H, Math.PI);
    for (let i = 1; i < last; i++) {
      const q = pts[i], r = q[2] ?? width;
      const now = at(i), d1 = far(i);
      let turn = now - was;
      if (turn > Math.PI) turn -= 2 * Math.PI;
      else if (turn < -Math.PI) turn += 2 * Math.PI;
      const [out, inn, side] = turn > 0 ? [right, left, -H] : [left, right, H];
      if (Math.abs(turn) < 0.12) out.push(q[0] + Math.cos(was + turn / 2 + side) * r, q[1] + Math.sin(was + turn / 2 + side) * r);
      else arc(out, q, was + side, turn);
      const t = Math.abs(turn / 2);
      if (t < 1 && Math.min(d0, d1) > 2 * r * Math.tan(t)) {
        const m = r / Math.cos(t);
        inn.push(q[0] + Math.cos(was + turn / 2 - side) * m, q[1] + Math.sin(was + turn / 2 - side) * m);
      } else inn.push(q[0] + Math.cos(was - side) * r, q[1] + Math.sin(was - side) * r, q[0], q[1], q[0] + Math.cos(now - side) * r, q[1] + Math.sin(now - side) * r);
      (was = now), (d0 = d1);
    }
    arc(right, pts[last], was - H, Math.PI);
  }
  c.moveTo(right[0], right[1]);
  for (let i = 2; i < right.length; i += 2) c.lineTo(right[i], right[i + 1]);
  for (let i = left.length - 2; i >= 0; i -= 2) c.lineTo(left[i], left[i + 1]);
  c.closePath();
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
  return [sweptLine(s, pts, live, k)];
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
  if (line.length === 1) line = [line[0], [line[0][0] + 0.02, line[0][1]]];
  line = line.map((q) => [q[0], q[1]]);
  const curve = curveAlong(line);
  const at = (q: number[]) => `${fmt(q[0], k)} ${fmt(q[1], k)}`;
  return { d: `M${at(line[0])}${curve.map((q) => `C${q.map(at).join(' ')}`).join('')}`, line: piecesOf(line[0], curve), mode: 'stroke', color: s.color, width: +(evenRadius(pen, size, p) * 2).toFixed(3), opacity: 1, cap: 'round' };
}

/**
 * Fountain pen, brush and pencil: the calmed centre line with a width that follows the pressure and gets thinner at both ends.
 * Both sides come from the same points, so they can't cross however thin the line gets or however fast it was written.
 * While it is drawn it already ends exactly where the finished one will, so nothing moves when the pen lifts.
 */
function sweptLine(s: InkStroke, pts: number[][], live: boolean, k: number): InkPath {
  const pen = s.pen!;
  const nib = NIBS[pen] ?? NIBS.fountain!;
  const size = s.width * 1000 * 1.15;
  const look = { mode: 'fill' as const, color: s.color, opacity: pen === 'pencil' ? 0.85 : 1, grain: pen === 'pencil' };
  const wide = (p: number) => size * easeOut(0.5 - nib.thin * (0.5 - p));
  // the pen just came down: as wide as the line that starts here, never the dot it may become
  if (live && pts.length === 1) return { ...look, d: outlinePath(ring(pts[0], wide(pts[0][2]) * 0.6), k) };
  const dot = live ? null : dotOutline(pts, size, pen);
  if (dot) return { ...look, d: outlinePath(dot, k) };
  let line = steadyPts(pressed(pts, size), size);
  if (line.length === 1) line = [line[0], [line[0][0] + 0.02, line[0][1], line[0][2]]];
  line = piecesOf(line[0], curveAlong(line), size / 2);
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const all = at[at.length - 1];
  const from = s.cut === true || s.cut === 'start' ? 0 : size * nib.from, to = s.cut === true || s.cut === 'end' ? 0 : size * nib.to;
  line = line.map(([x, y, p], i) => {
    const a = at[i] < from ? at[i] / from : 1, b = all - at[i] < to ? (all - at[i]) / to : 1;
    return [x, y, Math.max(0.01, wide(p) * Math.min(a * (2 - a), 1 - (1 - b) ** 3))];
  });
  return {
    ...look,
    line,
    // only drawings outside the canvases ask for it (SVG, exports)
    get d() {
      let d = '';
      const to = (c: string) => (x: number, y: number) => void (d += `${c}${fmt(x, k)} ${fmt(y, k)}`);
      fillLine({ moveTo: to('M'), lineTo: to('L'), closePath: () => void (d += 'Z') }, line, 0);
      return d;
    },
  };
}
const ring = ([x, y]: number[], r: number) => Array.from({ length: 16 }, (_, i) => [x + Math.cos((i / 16) * Math.PI * 2) * r, y + Math.sin((i / 16) * Math.PI * 2) * r]);

/** a mouse or a finger has no pressure: slow is firm, fast is light */
function pressed(pts: number[][], size: number): number[][] {
  if (pts.some((q) => Math.abs(q[2] - pts[0][2]) > 0.001)) return pts;
  let p = 0.5;
  return pts.map((q, i) => {
    const sp = i ? Math.min(1, Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) / size) : 0;
    p = Math.min(1, p + (1 - sp - p) * sp * 0.275);
    return [q[0], q[1], p];
  });
}

/**
 * The stroke being drawn, straight onto a canvas whose units are the viewBox (lib/liveInk.ts). The same geometry as
 * `inkPaths`; the marker's blending and the pencil's grain are up to the caller.
 */
export function paintLive(ctx: CanvasRenderingContext2D, s: InkStroke, ratio: number, shade?: (color: string) => string, live = true) {
  const color = (c: string, blend?: string) => (shade && !blend ? shade(c) : c);
  ctx.lineJoin = 'round';
  for (const p of inkPaths(s, ratio, live)) {
    const path = new Path2D(p.line ? undefined : p.d);
    if (p.line) fillLine(path, p.line, (p.width ?? 1) / 2);
    // the canvas as a whole is see-through for the highlighter
    ctx.globalAlpha = p.blend ? 1 : p.opacity;
    if (p.mode === 'fill' || p.line) (ctx.fillStyle = color(p.color)), ctx.fill(path);
    else {
      ctx.strokeStyle = color(p.color, p.blend);
      ctx.lineWidth = p.width ?? 1;
      ctx.lineCap = p.cap ?? 'round';
      ctx.stroke(path);
    }
  }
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
