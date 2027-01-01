/*
 * Ink geometry for notebooks (pure, tested in tests/ink.test.ts): lasso hits, the segment eraser, moving / scaling /
 * rotating strokes, shape recognition and perfect shapes, the live stabiliser and tidying handwritten words.
 * Strokes are in page coordinates (x 0..1 of the width, y 0..1 of the height). Distances are measured in page widths,
 * so y is multiplied by `ratio` (height / width) first.
 */
import type { InkStroke, ShapeKind } from '../types';

export type Pt = [number, number];
export type P3 = [number, number, number];

/* ------------------------------------------------------------------ basics */

export function pointInPoly(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

function segsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** distance from p to the segment a–b */
export function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const bx = b[0] - a[0], by = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * bx + (p[1] - a[1]) * by) / (bx * bx + by * by || 1)));
  return Math.hypot(p[0] - a[0] - t * bx, p[1] - a[1] - t * by);
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** bounding box of strokes (page coordinates), padded by half their width */
export function strokesBox(strokes: InkStroke[], ratio: number): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    const pad = s.width / 2;
    for (const [x, y] of s.pts) {
      x0 = Math.min(x0, x - pad);
      x1 = Math.max(x1, x + pad);
      y0 = Math.min(y0, y - pad / ratio);
      y1 = Math.max(y1, y + pad / ratio);
    }
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function unionBox(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/* ------------------------------------------------------------------ lasso */

/**
 * Element-wise lasso (like GoodNotes): a stroke is picked when any part of it is inside the loop or the loop crosses
 * it, so circling half a word picks the whole strokes. `poly` in page coordinates.
 */
export function lassoStrokes(strokes: InkStroke[], poly: Pt[]): number[] {
  if (poly.length < 3) return [];
  const out: number[] = [];
  strokes.forEach((s, i) => {
    if (s.pts.some(([x, y]) => pointInPoly(x, y, poly))) return void out.push(i);
    for (let k = 1; k < s.pts.length; k++) {
      const a: Pt = [s.pts[k - 1][0], s.pts[k - 1][1]], b: Pt = [s.pts[k][0], s.pts[k][1]];
      for (let j = 0; j < poly.length; j++) if (segsCross(a, b, poly[j], poly[(j + 1) % poly.length])) return void out.push(i);
    }
  });
  return out;
}

/** a rectangle (an image, a text box) is picked when the loop touches any part of it */
export function lassoBox(b: Box, poly: Pt[]): boolean {
  if (poly.length < 3) return false;
  const corners: Pt[] = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]];
  if (corners.some(([x, y]) => pointInPoly(x, y, poly))) return true;
  if (poly.some(([x, y]) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) return true;
  for (let i = 0; i < 4; i++) for (let j = 0; j < poly.length; j++) if (segsCross(corners[i], corners[(i + 1) % 4], poly[j], poly[(j + 1) % poly.length])) return true;
  return false;
}

/* ------------------------------------------------------------------ erasers */

/** indices of the strokes the eraser touches on its way from `a` to `b` (radius r in page widths) */
export function strokesHit(strokes: InkStroke[], a: Pt, b: Pt, ratio: number, r: number, onlyMarker = false): number[] {
  const A: Pt = [a[0], a[1] * ratio], B: Pt = [b[0], b[1] * ratio];
  const hits: number[] = [];
  const [x0, x1, y0, y1] = [Math.min(A[0], B[0]), Math.max(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[1], B[1])];
  strokes.forEach((s, i) => {
    if (onlyMarker && s.tool !== 'marker') return;
    const pad = r + s.width / 2;
    // most strokes are nowhere near: their box says so without looking at every point
    const b = boundsOf(s);
    if (b[0] > x1 + pad || b[2] < x0 - pad || b[1] * ratio > y1 + pad || b[3] * ratio < y0 - pad) return;
    const pts = s.pts;
    for (let k = 0; k < pts.length; k++) {
      const p: Pt = [pts[k][0], pts[k][1] * ratio];
      const q: Pt = [pts[Math.min(k + 1, pts.length - 1)][0], pts[Math.min(k + 1, pts.length - 1)][1] * ratio];
      // the eraser's path against the stroke's segment: close at an end, or crossing
      if (distToSeg(p, A, B) < pad || distToSeg(A, p, q) < pad || distToSeg(B, p, q) < pad || segsCross(p, q, A, B)) {
        hits.push(i);
        return;
      }
    }
  });
  return hits;
}

const bounds = new WeakMap<InkStroke, [number, number, number, number]>();
/** x0, y0, x1, y1 in page coordinates, looked up once per stroke (a finished stroke never changes in place) */
export function boundsOf(s: InkStroke) {
  let b = bounds.get(s);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of s.pts) (b[0] = Math.min(b[0], x)), (b[1] = Math.min(b[1], y)), (b[2] = Math.max(b[2], x)), (b[3] = Math.max(b[3], y));
    bounds.set(s, b);
  }
  return b;
}

/** the length of the small pieces the segment eraser removes (page widths) */
export const SEGMENT = 0.0032;

/** points at most `step` apart (pressure interpolated); a closed shape gets its closing side too */
export function resample(s: InkStroke, ratio: number, step = SEGMENT): P3[] {
  const src = s.shape && s.shape !== 'line' && s.shape !== 'arrow' ? [...s.pts, s.pts[0]] : s.pts;
  const out: P3[] = [];
  for (let k = 0; k < src.length; k++) {
    const p = src[k];
    if (k === 0) {
      out.push([p[0], p[1], p[2]]);
      continue;
    }
    const q = src[k - 1];
    const d = Math.hypot(p[0] - q[0], (p[1] - q[1]) * ratio);
    const n = Math.max(1, Math.ceil(d / step));
    for (let j = 1; j <= n; j++) {
      const t = j / n;
      out.push([q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t, q[2] + (p[2] - q[2]) * t]);
    }
  }
  return out;
}

/**
 * The segment eraser (like GoodNotes' precise eraser, but in small pieces, not pixels): every stroke the eraser
 * passes over loses the pieces under it and falls apart into the parts that are left. Returns null when nothing
 * changed. Shapes become ordinary lines (pieces of a rectangle are no rectangle any more).
 */
export function eraseSegments(strokes: InkStroke[], a: Pt, b: Pt, ratio: number, r: number, onlyMarker = false): InkStroke[] | null {
  const hit = new Set(strokesHit(strokes, a, b, ratio, r, onlyMarker));
  if (!hit.size) return null;
  const A: Pt = [a[0], a[1] * ratio], B: Pt = [b[0], b[1] * ratio];
  const out: InkStroke[] = [];
  strokes.forEach((s, i) => {
    if (!hit.has(i)) return void out.push(s);
    const pad = r + s.width / 2;
    const gone = (p: P3) => distToSeg([p[0], p[1] * ratio], A, B) < pad;
    const wasCut = (end: 'start' | 'end') => s.cut === true || s.cut === end;
    if (s.shape) {
      // a shape's corners are far apart: cut it into small pieces, which become ordinary lines
      const { shape: _shape, fill: _fill, ...rest } = s;
      let run: P3[] = [];
      const flush = () => {
        // shape lines are drawn 1.1× wide, the fineliner 0.95×: keep the pieces as wide as the shape was
        if (run.length >= 2 && pathLen(run, ratio) >= SEGMENT * 0.9) out.push({ ...rest, pen: 'fineliner', width: s.width * 1.16, pts: run, cut: true });
        run = [];
      };
      for (const p of resample(s, ratio)) {
        if (gone(p)) flush();
        else run.push(p);
      }
      return void flush();
    }
    /*
     * Handwriting keeps its own points: only the ends where the eraser cut are new (found on the segment between two
     * points). Resampling the whole stroke would change how it is smoothed and shaped when drawn, so a tidied word
     * would look different after a small erase. The stroke's own ends keep their tapers, only cut ends are blunt.
     */
    const pts = s.pts;
    let run: P3[] = [];
    let startCut = false;
    const flush = (endCut: boolean) => {
      if (run.length >= 2 && pathLen(run, ratio) >= SEGMENT * 0.9) {
        const sc = startCut || (run[0] === pts[0] && wasCut('start'));
        const ec = endCut || (run[run.length - 1] === pts[pts.length - 1] && wasCut('end'));
        const { cut: _cut, ...rest } = s;
        out.push({ ...rest, pts: run, ...(sc && ec ? { cut: true } : sc ? { cut: 'start' as const } : ec ? { cut: 'end' as const } : {}) });
      }
      run = [];
      startCut = false;
    };
    const lerp = (p: P3, q: P3, t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
    let inside = gone(pts[0]);
    if (!inside) run.push(pts[0]);
    for (let k = 1; k < pts.length; k++) {
      const q = pts[k - 1], p = pts[k];
      const d = Math.hypot(p[0] - q[0], (p[1] - q[1]) * ratio);
      const n = Math.max(1, Math.ceil(d / (SEGMENT / 4)));
      for (let j = 1; j <= n; j++) {
        const t = j / n;
        const at = j === n ? p : lerp(q, p, t);
        const now = gone(at);
        if (now !== inside) {
          if (now) {
            // the eraser starts: end the piece where it was still outside
            if (j > 1 || run[run.length - 1] !== q) run.push(lerp(q, p, (j - 1) / n));
            flush(true);
          } else {
            run = [at];
            startCut = true;
          }
          inside = now;
        } else if (!now && j === n) run.push(p);
      }
    }
    if (!inside) flush(false);
  });
  return out;
}

const pathLen = (pts: P3[] | Pt[], ratio: number) => {
  let l = 0;
  for (let k = 1; k < pts.length; k++) l += Math.hypot(pts[k][0] - pts[k - 1][0], (pts[k][1] - pts[k - 1][1]) * ratio);
  return l;
};

/* ------------------------------------------------------------------ transforms */

/** an affine map in page-width units (y already × ratio): x' = a x + c y + e, y' = b x + d y + f */
export type Mat = [number, number, number, number, number, number];
export const IDENT: Mat = [1, 0, 0, 1, 0, 0];

export const matScaleRotate = (cx: number, cy: number, s: number, rot: number, dx = 0, dy = 0): Mat => {
  const c = Math.cos(rot) * s, n = Math.sin(rot) * s;
  return [c, n, -n, c, cx - c * cx + n * cy + dx, cy - n * cx - c * cy + dy];
};

/** apply `m` (page-width units) to a stroke; widths scale with it */
export function transformStroke(s: InkStroke, m: Mat, ratio: number): InkStroke {
  const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  return {
    ...s,
    width: s.width * scale,
    pts: s.pts.map(([x, y, p]) => {
      const Y = y * ratio;
      return [m[0] * x + m[2] * Y + m[4], (m[1] * x + m[3] * Y + m[5]) / ratio, p] as P3;
    }),
  };
}

/* ------------------------------------------------------------------ shapes */

/** Ramer–Douglas–Peucker on points in page-width units */
export function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  let best = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distToSeg(pts[i], pts[0], pts[pts.length - 1]);
    if (d > best) (best = d), (at = i);
  }
  if (best <= eps) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, at + 1), eps).slice(0, -1), ...simplify(pts.slice(at), eps)];
}

const snapAngle = (a: Pt, b: Pt): Pt => {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const step = Math.PI / 4;
  const near = Math.round(ang / step) * step;
  if (Math.abs(ang - near) > (4 * Math.PI) / 180) return b;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [a[0] + Math.cos(near) * len, a[1] + Math.sin(near) * len];
};

export interface ShapeFit {
  kind: ShapeKind;
  /** points in page-width units (y × ratio) */
  pts: Pt[];
}

/**
 * Recognise a hand-drawn shape (shape tool "Auto", or holding the pen still at the end of a stroke): a line, a circle /
 * ellipse, a triangle, a rectangle (or another polygon). Returns null when it doesn't look like any of them.
 */
export function recognizeShape(raw: Pt[], opts: { basic?: boolean } = {}): ShapeFit | null {
  if (raw.length < 4) return null;
  const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const diag = Math.hypot(maxX - minX, maxY - minY);
  if (diag < 0.015) return null;
  const len = pathLen(raw, 1);
  const first = raw[0], last = raw[raw.length - 1];
  const gap = Math.hypot(last[0] - first[0], last[1] - first[1]);

  // a straight line: every point close to the chord
  const chord = Math.hypot(last[0] - first[0], last[1] - first[1]);
  if (chord > diag * 0.9) {
    const dev = Math.max(...raw.map((p) => distToSeg(p, first, last)));
    if (dev < Math.max(0.006, chord * 0.07)) return { kind: 'line', pts: [first, snapAngle(first, last)] };
  }

  const closed = gap < Math.max(0.02, diag * 0.22) && len > diag * 1.6;
  if (!closed) {
    // an arrow drawn in one go: a long shaft, then a short head going back
    const simp = simplify(raw, diag * 0.08);
    if (simp.length === 4 || simp.length === 5) {
      const seg = (i: number) => Math.hypot(simp[i + 1][0] - simp[i][0], simp[i + 1][1] - simp[i][1]);
      const shaft = seg(0);
      if (shaft > diag * 0.6 && seg(1) < shaft * 0.45 && seg(2) < shaft * 0.6) return { kind: 'arrow', pts: [simp[0], snapAngle(simp[0], simp[1])] };
    }
    return null;
  }

  if (opts.basic) return basicShape(raw, minX, minY, maxX, maxY);

  // closed: an ellipse when the points keep an even distance to the fitted ellipse
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, rx = (maxX - minX) / 2, ry = (maxY - minY) / 2;
  if (rx > 0 && ry > 0) {
    const err = raw.reduce((a, [x, y]) => a + Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1), 0) / raw.length;
    const simp = simplify([...raw, raw[0]], diag * 0.09);
    const corners = simp.length - 1;
    if (err < 0.11 && corners > 4) return { kind: 'ellipse', pts: ellipsePts(cx, cy, Math.abs(rx - ry) < Math.max(rx, ry) * 0.12 ? (rx + ry) / 2 : rx, Math.abs(rx - ry) < Math.max(rx, ry) * 0.12 ? (rx + ry) / 2 : ry) };
  }
  // a polygon: the corners of the simplified loop
  let corners = simplify([...raw, raw[0]], diag * 0.085).slice(0, -1);
  // drop corners that are almost straight through
  corners = corners.filter((p, i) => {
    const a = corners[(i - 1 + corners.length) % corners.length], b = corners[(i + 1) % corners.length];
    const v1 = [p[0] - a[0], p[1] - a[1]], v2 = [b[0] - p[0], b[1] - p[1]];
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]) || 1);
    return cos < 0.92;
  });
  if (corners.length === 3) return { kind: 'triangle', pts: corners };
  if (corners.length === 4) {
    // nearly right angles and nearly axis-parallel → a clean rectangle
    const square = corners.every((p, i) => {
      const a = corners[(i + 3) % 4], b = corners[(i + 1) % 4];
      const v1 = [a[0] - p[0], a[1] - p[1]], v2 = [b[0] - p[0], b[1] - p[1]];
      return Math.abs(v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]) || 1) < 0.26;
    });
    const tilt = Math.abs(Math.atan2(corners[1][1] - corners[0][1], corners[1][0] - corners[0][0]) % (Math.PI / 2));
    if (square && (tilt < 0.14 || tilt > Math.PI / 2 - 0.14)) return { kind: 'rect', pts: rectPts(minX, minY, maxX, maxY) };
    return { kind: 'polygon', pts: corners };
  }
  if (corners.length >= 5 && corners.length <= 8) return { kind: 'polygon', pts: corners };
  if (rx > 0 && ry > 0) return { kind: 'ellipse', pts: ellipsePts(cx, cy, rx, ry) };
  return null;
}

/**
 * Hold-to-shape: a closed loop always becomes one of the shapes people mean when they draw one by hand — a circle /
 * oval, a rectangle (also turned) or a triangle — whichever fits the points best. No pentagons from a wobbly circle.
 */
function basicShape(raw: Pt[], minX: number, minY: number, maxX: number, maxY: number): ShapeFit {
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, rx = Math.max((maxX - minX) / 2, 1e-6), ry = Math.max((maxY - minY) / 2, 1e-6);
  const diag = Math.hypot(maxX - minX, maxY - minY);
  // how far the points are from each candidate, relative to its size (≈ the same scale for all three)
  const ellErr = raw.reduce((a, [x, y]) => a + Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1), 0) / raw.length;
  const rect = fitRect(raw);
  const half = Math.max(1e-6, Math.min(rect.w, rect.h) / 2);
  const rectErr = raw.reduce((a, p) => a + edgeDist(p, rect.pts), 0) / raw.length / half;
  let corners = simplify([...raw, raw[0]], diag * 0.11).slice(0, -1);
  corners = corners.filter((p, i) => {
    const a = corners[(i - 1 + corners.length) % corners.length], b = corners[(i + 1) % corners.length];
    const v1 = [p[0] - a[0], p[1] - a[1]], v2 = [b[0] - p[0], b[1] - p[1]];
    return (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]) || 1) < 0.85;
  });
  if (corners.length === 3) {
    const tri = corners;
    const triErr = raw.reduce((a, p) => a + edgeDist(p, tri), 0) / raw.length / Math.max(1e-6, diag / 4);
    if (triErr < Math.min(ellErr, rectErr) * 1.3) return { kind: 'triangle', pts: tri };
  }
  // a hand-drawn circle has round corners, so its corner count says little: compare the fits; ties go to the ellipse
  if (rectErr < ellErr * 0.8 && corners.length >= 3 && corners.length <= 5) {
    if (Math.abs(rect.angle) < 0.17) return { kind: 'rect', pts: rectPts(minX, minY, maxX, maxY) };
    return { kind: 'rect', pts: rect.pts };
  }
  const round = Math.abs(rx - ry) < Math.max(rx, ry) * 0.14;
  return { kind: 'ellipse', pts: ellipsePts(cx, cy, round ? (rx + ry) / 2 : rx, round ? (rx + ry) / 2 : ry) };
}

/** distance from a point to the outline of a closed polygon */
const edgeDist = (p: Pt, poly: Pt[]) => Math.min(...poly.map((a, i) => distToSeg(p, a, poly[(i + 1) % poly.length])));

/** the rectangle around the points, turned to the angle (mod 90°) of the loop's longest sides */
function fitRect(raw: Pt[]): { pts: Pt[]; w: number; h: number; angle: number } {
  // the direction of the outline, weighted by length, folded into 0..90°: sin/cos of 4θ average without the 90° ambiguity
  let sx = 0, sy = 0;
  for (let k = 1; k < raw.length; k++) {
    const dx = raw[k][0] - raw[k - 1][0], dy = raw[k][1] - raw[k - 1][1];
    const l = Math.hypot(dx, dy);
    if (!l) continue;
    const a = Math.atan2(dy, dx) * 4;
    sx += Math.cos(a) * l;
    sy += Math.sin(a) * l;
  }
  const angle = Math.atan2(sy, sx) / 4;
  const c = Math.cos(angle), n = Math.sin(angle);
  // into the turned frame, take the box, back again
  const us = raw.map(([x, y]) => x * c + y * n), vs = raw.map(([x, y]) => -x * n + y * c);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const back = (u: number, v: number): Pt => [u * c - v * n, u * n + v * c];
  return { pts: [back(u0, v0), back(u1, v0), back(u1, v1), back(u0, v1)], w: u1 - u0, h: v1 - v0, angle };
}

/**
 * The even version of a shape (two fingers held down while a shape is held, or ⇧): an oval becomes a circle, a
 * rectangle a square, a triangle an equilateral one — around the same centre.
 */
export function evenShape(kind: ShapeKind, pts: Pt[]): Pt[] {
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  if (kind === 'ellipse') {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const r = (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys)) / 4;
    const mx = (Math.max(...xs) + Math.min(...xs)) / 2, my = (Math.max(...ys) + Math.min(...ys)) / 2;
    return ellipsePts(mx, my, r, r);
  }
  if ((kind === 'rect' && pts.length === 4) || (kind === 'triangle' && pts.length === 3)) {
    // keep the turn of the first side; the size is the mean side
    const sides = pts.map((p, i) => Math.hypot(pts[(i + 1) % pts.length][0] - p[0], pts[(i + 1) % pts.length][1] - p[1]));
    const side = sides.reduce((a, b) => a + b, 0) / sides.length;
    const a0 = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);
    const n = pts.length;
    // a regular polygon with that side, its first side at a0, centred where the shape was
    const R = side / (2 * Math.sin(Math.PI / n));
    const start = a0 - Math.PI / 2 - Math.PI / n;
    return Array.from({ length: n }, (_, i) => {
      const t = start - (i * 2 * Math.PI) / n * -1;
      return [cx + R * Math.cos(t), cy + R * Math.sin(t)] as Pt;
    });
  }
  return pts;
}

export const rectPts = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
export const ellipsePts = (cx: number, cy: number, rx: number, ry: number, n = 72): Pt[] =>
  Array.from({ length: n }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2) * rx, cy + Math.sin((i / n) * Math.PI * 2) * ry] as Pt);

/** a shape dragged from `a` to `b` (page-width units); ⇧ / `even` makes squares, circles and 45° lines */
export function shapeFromDrag(kind: ShapeKind, a: Pt, b: Pt, even = false): Pt[] {
  let [x1, y1] = b;
  if (kind === 'line' || kind === 'arrow') return [a, even ? snapAngle(a, b) : b];
  if (even) {
    const s = Math.max(Math.abs(x1 - a[0]), Math.abs(y1 - a[1]));
    x1 = a[0] + Math.sign(x1 - a[0] || 1) * s;
    y1 = a[1] + Math.sign(y1 - a[1] || 1) * s;
  }
  const x0 = Math.min(a[0], x1), X = Math.max(a[0], x1), y0 = Math.min(a[1], y1), Y = Math.max(a[1], y1);
  if (kind === 'ellipse') return ellipsePts((x0 + X) / 2, (y0 + Y) / 2, (X - x0) / 2, (Y - y0) / 2);
  if (kind === 'triangle') return [[(x0 + X) / 2, y0], [X, Y], [x0, Y]];
  return rectPts(x0, y0, X, Y);
}

/** page-width units → stroke points (page coordinates, even pressure) */
export const toStrokePts = (pts: Pt[], ratio: number): P3[] => pts.map(([x, y]) => [x, y / ratio, 0.5]);

/* ------------------------------------------------------------------ live smoothing */

/** the pen gets slower or turns: the last 12 ms or so against the 12 ms before */
function slows(trail: P3[], ratio: number): boolean {
  const n = trail.length;
  const z = trail[n - 1];
  let m = n - 2;
  while (m > 1 && z[2] - trail[m][2] < 12) m--;
  let o = m - 1;
  while (o > 0 && trail[m][2] - trail[o][2] < 12) o--;
  const v = (a: P3, b: P3): Pt => [(b[0] - a[0]) / Math.max(1, b[2] - a[2]), ((b[1] - a[1]) * ratio) / Math.max(1, b[2] - a[2])];
  const v0 = v(trail[o], trail[m]), v1 = v(trail[m], z);
  const s0 = Math.hypot(...v0), s1 = Math.hypot(...v1);
  return !s0 || !s1 || s1 < s0 * 0.95 || v0[0] * v1[0] + v0[1] * v1[1] < s0 * s1 * 0.9;
}

/**
 * The foreseen points that may be shown in front of the pen. Not where it slows down or turns: the system foresees it going
 * straight on, the line would shoot past the tip of a letter and shrink back. `trail` = the last samples [x, y, time].
 */
export function aheadOf(trail: P3[], next: P3[], width: number, ratio: number): P3[] {
  const n = trail.length;
  if (n < 2 || !next.length) return [];
  const z = trail[n - 1];
  // a stroke that just began only gets faster
  if (n >= 5 && slows(trail, ratio)) return [];
  const out: P3[] = [];
  for (const q of next) {
    const far = Math.hypot(q[0] - z[0], (q[1] - z[1]) * ratio);
    if (far > width) {
      const k = width / far;
      out.push([z[0] + (q[0] - z[0]) * k, z[1] + (q[1] - z[1]) * k, q[2]]);
      break;
    }
    out.push(q);
  }
  return out;
}

/** sample `i` averaged with up to `reach` samples on both sides, as many on each. A turn stays where the pen made it */
function calm(raw: P3[], i: number, reach: number): P3 {
  const q = raw[i];
  const n = Math.min(reach, i, raw.length - 1 - i);
  if (!n) return [q[0], q[1], q[2]];
  const a = raw[i - n], b = raw[i + n];
  let x = q[0], y = q[1], p = q[2], w = 1;
  for (let k = 1; k <= n; k++) {
    const g = 1 - k / (n + 1);
    for (const s of [raw[i - k], raw[i + k]]) (x += s[0] * g), (y += s[1] * g), (p += s[2] * g), (w += g);
  }
  const keep = turnKeep(q[0] - a[0], q[1] - a[1], b[0] - q[0], b[1] - q[1]);
  return [x / w + (q[0] - x / w) * keep, y / w + (q[1] - y / w) * keep, p / w];
}
/** 0 where a line goes on (almost) straight, 1 where it turns sharply: what smoothing must leave alone there */
function turnKeep(ax: number, ay: number, bx: number, by: number) {
  const l = Math.hypot(ax, ay) * Math.hypot(bx, by);
  if (!l) return 0;
  return Math.max(0, Math.min(1, (0.65 - (ax * bx + ay * by) / l) / 0.5));
}

/**
 * The stabiliser behind "Smoothing" (like Procreate's StreamLine): the line follows the pen through a short
 * time-based spring, so shaky hands make calm lines. strength 0..1; tau up to 70 ms. On lift the line catches up
 * with the pen (`finish`).
 */
export class Stabilizer {
  private x = 0;
  private y = 0;
  private p = 0.5;
  private t = 0;
  private on = false;
  /** light smoothing: the samples as they came, and how many are smoothed for good */
  private raw: P3[] = [];
  private done = 0;
  private reach: number;
  /** up to a half, a point is smoothed with the samples around it, a few behind the pen: nothing lags, and what the line
   *  showed stays (`calm`). Stronger smoothing trails behind the pen on purpose */
  constructor(private strength: number) {
    this.reach = strength > 0 && strength <= 0.5 ? Math.max(1, Math.round(strength * 12)) : 0;
  }
  push(x: number, y: number, p: number, t: number): P3 {
    if (this.reach) {
      this.raw.push([x, y, p]);
      this.on = true;
      if (this.raw.length > this.reach + 1) this.done++;
      return calm(this.raw, this.done, this.reach);
    }
    if (!this.on || this.strength <= 0) {
      this.on = true;
      [this.x, this.y, this.p, this.t] = [x, y, p, t];
      return [x, y, p];
    }
    const dt = Math.max(1, Math.min(50, t - this.t));
    this.t = t;
    const tau = 70 * this.strength * this.strength + 4;
    const k = 1 - Math.exp(-dt / tau);
    this.x += (x - this.x) * k;
    this.y += (y - this.y) * k;
    this.p += (p - this.p) * Math.min(1, k * 1.5);
    return [this.x, this.y, this.p];
  }
  /** the pressure so far was a guess: this is the first real one */
  pressure(p: number) {
    this.p = p;
    for (const q of this.raw) q[2] = p;
  }
  /** points that bring the line from where it is to the pen's last position */
  finish(x: number, y: number, p: number): P3[] {
    if (!this.on || this.strength <= 0) return [];
    if (this.reach) return this.raw.slice(this.done + 1).map((_, i) => calm(this.raw, this.done + 1 + i, this.reach));
    const out: P3[] = [];
    for (let i = 1; i <= 4; i++) {
      const t = i / 4;
      out.push([this.x + (x - this.x) * t, this.y + (y - this.y) * t, this.p + (p - this.p) * t]);
    }
    return out;
  }
}

/**
 * A pen's pressure, sample by sample. The Pencil says 0 when it has no reading, above all in the last samples as it lifts:
 * that is no pressure of its own, so the line goes on as it was (taking it for a medium one ended every line in a dot).
 * `first` is true for the first real reading after samples without one.
 */
export class PenPressure {
  private last = 0;
  private guessed = false;
  next(raw: number): { p: number; first: boolean } {
    if (raw > 0) {
      const first = this.guessed && !this.last;
      this.last = raw;
      return { p: raw, first };
    }
    if (!this.last) this.guessed = true;
    return { p: this.last || 0.5, first: false };
  }
}

/**
 * Without the hook a lifting pen leaves: as the tip comes off the glass it slides a little to the side, with next to no
 * pressure. Only a short end (at most 1.5 line widths) that is much lighter than the stroke and turns away from it goes.
 */
export function trimLift(pts: P3[], width: number, ratio: number): P3[] {
  if (pts.length < 8) return pts;
  const usual = pts.map((q) => q[2]).sort((a, b) => a - b)[pts.length >> 1];
  let k = pts.length - 1;
  while (k > 4 && pts[k][2] < usual * 0.4) k--;
  if (k === pts.length - 1) return pts;
  const to = (a: P3, b: P3): Pt => [b[0] - a[0], (b[1] - a[1]) * ratio];
  let len = 0;
  for (let i = k + 1; i < pts.length; i++) len += Math.hypot(...to(pts[i - 1], pts[i]));
  if (len > width * 1.5) return pts;
  // the direction it was drawn in, over about two line widths
  let j = k;
  while (j > 0 && Math.hypot(...to(pts[j], pts[k])) < width * 2) j--;
  const a = to(pts[j], pts[k]), b = to(pts[k], pts[pts.length - 1]);
  const cos = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
  return cos < 0.65 ? pts.slice(0, k + 1) : pts;
}

/* ------------------------------------------------------------------ tidying words (post-beautify) */

/** ruled lines of a page, in page widths from the top (lined / Cornell paper) */
export function ruledLines(template: string, ratio: number): number[] {
  const H = 1000 * ratio;
  const ys: number[] = [];
  if (template === 'lined') {
    // the lines repeat every 34 units from 110 down, and from 110 − H upwards (background tiles), see ink.css
    for (let y = 110 + 34; y < H; y += 34) ys.push(y);
    for (let y = 110 - H + 34; y <= 110; y += 34) if (y > 0) ys.push(y);
  } else if (template === 'cornell') {
    for (let y = 34; y < H; y += 34) ys.push(y);
  }
  return ys.sort((a, b) => a - b).map((y) => y / 1000);
}

interface Word {
  idx: number[];
  box: { x0: number; x1: number; y0: number; y1: number };
}

const boxOf = (s: InkStroke, ratio: number) => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of s.pts) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y * ratio);
    y1 = Math.max(y1, y * ratio);
  }
  return { x0, x1, y0, y1 };
};

/** group strokes into words: same line (vertical overlap), small horizontal gaps */
export function groupWords(strokes: InkStroke[], idx: number[], ratio: number): Word[] {
  const items = idx.map((i) => ({ i, b: boxOf(strokes[i], ratio) })).filter((o) => isFinite(o.b.x0));
  if (!items.length) return [];
  const hs = items.map((o) => o.b.y1 - o.b.y0).sort((a, b) => a - b);
  const letter = Math.max(0.008, hs[Math.floor(hs.length / 2)]);
  items.sort((a, b) => a.b.x0 - b.b.x0);
  const words: Word[] = [];
  for (const o of items) {
    const w = words.find((w) => {
      const vo = Math.min(w.box.y1, o.b.y1) - Math.max(w.box.y0, o.b.y0);
      const minH = Math.min(w.box.y1 - w.box.y0, o.b.y1 - o.b.y0) || letter;
      const gap = o.b.x0 - w.box.x1;
      return vo > minH * 0.25 && gap < letter * 0.55;
    });
    if (w) {
      w.idx.push(o.i);
      w.box = { x0: Math.min(w.box.x0, o.b.x0), x1: Math.max(w.box.x1, o.b.x1), y0: Math.min(w.box.y0, o.b.y0), y1: Math.max(w.box.y1, o.b.y1) };
    } else words.push({ idx: [o.i], box: { ...o.b } });
  }
  return words;
}

/** a light Gaussian smoothing of a stroke's wobble (ends stay put) */
export function smoothPts(pts: P3[], passes = 2): P3[] {
  let cur = pts;
  for (let n = 0; n < passes; n++) {
    if (cur.length < 4) return cur;
    cur = cur.map((p, i) => {
      if (i === 0 || i === cur.length - 1) return p;
      const a = cur[i - 1], b = cur[i + 1];
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4, (a[2] + 2 * p[2] + b[2]) / 4] as P3;
    });
  }
  return cur;
}

/* ------------------------------------------------------------------ beautifying letters (inside tidyWords) */

const arcLens = (pts: P3[]) => {
  const L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return L;
};

/** the same number of points, evenly spaced along the line (a quick Pencil leaves gaps, a slow one clusters) */
export function evenSpacing(pts: P3[]): P3[] {
  const n = pts.length;
  if (n < 3) return pts;
  const L = arcLens(pts);
  const total = L[n - 1];
  if (!(total > 0)) return pts;
  const out: P3[] = [pts[0]];
  let k = 1;
  for (let j = 1; j < n - 1; j++) {
    const at = (total * j) / (n - 1);
    while (k < n - 1 && L[k] < at) k++;
    const a = pts[k - 1], b = pts[k];
    const t = (at - L[k - 1]) / (L[k] - L[k - 1] || 1);
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  }
  out.push(pts[n - 1]);
  return out;
}

/** indices of sharp corners (turning more than `deg` over a short window), ends included */
export function cornersOf(pts: P3[], deg = 62): number[] {
  const n = pts.length;
  const k = Math.max(2, Math.round(n / 28));
  const turn: number[] = new Array(n).fill(0);
  for (let i = k; i < n - k; i++) {
    const ax = pts[i][0] - pts[i - k][0], ay = pts[i][1] - pts[i - k][1];
    const bx = pts[i + k][0] - pts[i][0], by = pts[i + k][1] - pts[i][1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (!la || !lb) continue;
    turn[i] = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb))));
  }
  const lim = (deg * Math.PI) / 180;
  const out = [0];
  for (let i = k; i < n - k; i++) {
    if (turn[i] < lim) continue;
    let peak = true;
    for (let j = Math.max(0, i - k); j <= Math.min(n - 1, i + k); j++) if (turn[j] > turn[i] || (turn[j] === turn[i] && j < i)) peak = false;
    if (peak && i - out[out.length - 1] > 1) out.push(i);
  }
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}

/** Taubin smoothing (λ|μ): smooths wobble like a Gaussian but keeps curves their size; the ends stay put */
function taubin(pts: P3[], passes: number, closed = false): P3[] {
  let cur = pts;
  const n = cur.length;
  for (let p = 0; p < passes * 2; p++) {
    const f = p % 2 ? -0.53 : 0.5;
    const prev = cur;
    cur = prev.map((q, i) => {
      if (!closed && (i === 0 || i === n - 1)) return q;
      const a = prev[(i - 1 + n) % n], b = prev[(i + 1) % n];
      return [q[0] + f * ((a[0] + b[0]) / 2 - q[0]), q[1] + f * ((a[1] + b[1]) / 2 - q[1]), q[2]] as P3;
    });
  }
  return cur;
}

/** a piece between two corners: nearly straight → straight, otherwise a smooth, round curve */
function cleanPiece(seg: P3[]): P3[] {
  const n = seg.length;
  if (n < 3) return seg;
  const a = seg[0], b = seg[n - 1];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const chord = Math.hypot(dx, dy);
  const L = arcLens(seg);
  let dev = 0;
  if (chord > 0) for (const q of seg) dev = Math.max(dev, Math.abs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) / chord);
  if (chord > 0 && dev < chord * 0.055 && L[n - 1] < chord * 1.04) {
    // a stroke of a letter meant to be straight (l, t, k, x …)
    return seg.map((q, i) => {
      const t = L[i] / (L[n - 1] || 1);
      return [a[0] + dx * t, a[1] + dy * t, q[2]] as P3;
    });
  }
  return taubin(seg, Math.min(10, Math.max(2, Math.round(n / 5))));
}

/** a stroke that closes on itself without corners (o, 0, the bowl of a, d, g): pulled towards a clean oval */
function roundLoop(pts: P3[], amount = 0.4): P3[] {
  const n = pts.length;
  const mx = pts.reduce((s, q) => s + q[0], 0) / n, my = pts.reduce((s, q) => s + q[1], 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) (sxx += (x - mx) ** 2), (syy += (y - my) ** 2), (sxy += (x - mx) * (y - my));
  (sxx /= n), (syy /= n), (sxy /= n);
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const c = Math.cos(th), s = Math.sin(th);
  let su = 0, sv = 0;
  for (const [x, y] of pts) {
    const u = (x - mx) * c + (y - my) * s, v = -(x - mx) * s + (y - my) * c;
    (su += u * u), (sv += v * v);
  }
  // points spread evenly round an ellipse have a variance of a² / 2
  const A = Math.sqrt((2 * su) / n), B = Math.sqrt((2 * sv) / n);
  if (!A || !B || Math.min(A, B) / Math.max(A, B) < 0.18) return pts;
  return pts.map((q) => {
    const u = (q[0] - mx) * c + (q[1] - my) * s, v = -(q[0] - mx) * s + (q[1] - my) * c;
    const ph = Math.atan2(v / B, u / A);
    const tu = A * Math.cos(ph), tv = B * Math.sin(ph);
    const x = mx + tu * c - tv * s, y = my + tu * s + tv * c;
    return [q[0] + (x - q[0]) * amount, q[1] + (y - q[1]) * amount, q[2]] as P3;
  });
}

/**
 * One handwritten stroke made cleaner, in page widths (y already × ratio), same point count: points evenly spaced,
 * split at its sharp corners; pieces meant to be straight become straight, curves are smoothed round without
 * shrinking, a closed loop is pulled towards an oval. Short strokes (dots, i / j dots) are left alone.
 */
export function beautifyStroke(pts: P3[]): P3[] {
  const n = pts.length;
  if (n < 6) return pts;
  const even = evenSpacing(pts);
  const L = arcLens(even);
  const len = L[n - 1];
  if (len < 0.004) return pts;
  const corners = cornersOf(even);
  let out: P3[] = [];
  for (let c = 0; c < corners.length - 1; c++) {
    const piece = cleanPiece(even.slice(corners[c], corners[c + 1] + 1));
    out = out.concat(c ? piece.slice(1) : piece);
  }
  const ends = Math.hypot(out[0][0] - out[n - 1][0], out[0][1] - out[n - 1][1]);
  if (corners.length === 2 && ends < len * 0.12) {
    // closed: smooth across the join as well, then round it
    out = roundLoop(taubin(out, 2, true));
  }
  return out;
}

/** the lean of an upright stroke from vertical (radians, + = top to the right), or null for round / flat ones */
function uprightLean(pts: P3[]): number | null {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
  if (y1 - y0 < (x1 - x0) * 1.8) return null;
  const n = pts.length;
  const mx = pts.reduce((s, q) => s + q[0], 0) / n, my = pts.reduce((s, q) => s + q[1], 0) / n;
  let sxy = 0, syy = 0;
  for (const [x, y] of pts) (sxy += (x - mx) * (y - my)), (syy += (y - my) ** 2);
  // x = slope · y: positive slope with y down means the top leans left
  return -Math.atan(sxy / (syy || 1));
}

const rotateAbout = (pts: P3[], a: number): P3[] => {
  const n = pts.length;
  const mx = pts.reduce((s, q) => s + q[0], 0) / n, my = pts.reduce((s, q) => s + q[1], 0) / n;
  const c = Math.cos(a), s = Math.sin(a);
  return pts.map(([x, y, p]) => [mx + (x - mx) * c - (y - my) * s, my + (x - mx) * s + (y - my) * c, p] as P3);
};

/**
 * The letters of one word (strokes in page widths, levelled): each stroke beautified; upright strokes lean like the
 * word's other upright strokes (a part of the difference, at most 7°); strokes that end just off the baseline are
 * set onto it. Descenders, dots and accents keep their place.
 */
export function beautifyLetters(letters: P3[][], base: number): P3[][] {
  const out = letters.map(beautifyStroke);
  const hs = out.map((pts) => {
    let y0 = Infinity, y1 = -Infinity;
    for (const q of pts) (y0 = Math.min(y0, q[1])), (y1 = Math.max(y1, q[1]));
    return y1 - y0;
  });
  const xh = [...hs].sort((a, b) => a - b)[Math.floor(hs.length / 2)] || 0;
  // slant: only when the word has a few upright strokes to agree on
  const leans = out.map((pts, i) => (hs[i] > xh * 0.8 && pts.length >= 6 ? uprightLean(pts) : null));
  const known = leans.filter((a): a is number => a !== null).sort((a, b) => a - b);
  const slant = known.length >= 2 ? known[Math.floor(known.length / 2)] : null;
  const cap = (7 * Math.PI) / 180;
  return out.map((pts, i) => {
    let p = pts;
    const l = leans[i];
    if (slant !== null && l !== null) {
      const d = Math.max(-cap, Math.min(cap, (slant - l) * 0.6));
      // with y pointing down, turning by +d moves the top of the stroke to the right: its lean grows by d
      if (Math.abs(d) > 0.004) p = rotateAbout(p, d);
    }
    if (xh > 0 && hs[i] > xh * 0.3) {
      const bottom = p.reduce((m, q) => Math.max(m, q[1]), -Infinity);
      const off = base - bottom;
      if (Math.abs(off) < xh * 0.28 && Math.abs(off) > 1e-5) p = p.map(([x, y, z]) => [x, y + off * 0.75, z] as P3);
    }
    return p;
  });
}

export interface TidyOptions {
  /** ruled lines in page widths (ruledLines) to sit words on */
  lines?: number[];
}

/**
 * Tidy handwriting after it was written (like Apple Notes' straighten): the given strokes are grouped into words;
 * each word is turned level (when it leans 1.5°–20°), its wobble smoothed, words of one line share one baseline, and
 * on ruled paper a word close to a line is set onto it. Then every letter is beautified (beautifyLetters): straight
 * strokes straight, curves round, loops oval, upright strokes at the word's slant, letters on the baseline. Drawings (tall or long strokes) are left alone.
 * Returns the new strokes (same order, same point counts so the change can be animated) or null.
 */
export function tidyWords(strokes: InkStroke[], idx: number[], ratio: number, opts: TidyOptions = {}): InkStroke[] | null {
  const cand = idx.filter((i) => strokes[i] && strokes[i].tool === 'pen' && !strokes[i].shape && strokes[i].pts.length > 1);
  if (!cand.length) return null;
  const words = groupWords(strokes, cand, ratio);
  const next = strokes.slice();
  let changed = false;
  const baselines: { w: Word; base: number; h: number; mat: Mat }[] = [];
  for (const w of words) {
    const h = w.box.y1 - w.box.y0;
    const wd = w.box.x1 - w.box.x0;
    // handwriting is small: skip drawings, diagrams, big headings scribbles
    if (h > 0.07 || h < 0.004 || wd > 0.75) continue;
    const pts: Pt[] = [];
    for (const i of w.idx) for (const [x, y] of strokes[i].pts) pts.push([x, y * ratio]);
    // lean: least squares slope of all points (words are much wider than tall)
    let ang = 0;
    if (wd > h * 1.6) {
      const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      let sxy = 0, sxx = 0;
      for (const [x, y] of pts) (sxy += (x - mx) * (y - my)), (sxx += (x - mx) ** 2);
      const a = Math.atan(sxy / (sxx || 1));
      if (Math.abs(a) > (1.5 * Math.PI) / 180 && Math.abs(a) < (20 * Math.PI) / 180) ang = a;
    }
    const cx = (w.box.x0 + w.box.x1) / 2, cy = (w.box.y0 + w.box.y1) / 2;
    const mat = matScaleRotate(cx, cy, 1, -ang);
    // the baseline after levelling: where most of the ink ends at the bottom (80th percentile ignores descenders)
    const yl = pts.map(([x, y]) => mat[1] * x + mat[3] * y + mat[5]).sort((a, b) => a - b);
    const base = yl[Math.floor(yl.length * 0.8)];
    baselines.push({ w, base, h: yl[yl.length - 1] - yl[0], mat });
  }
  // words on one line share the median baseline when they are close to it
  for (const b of baselines) {
    const peers = baselines.filter((o) => Math.abs(o.base - b.base) < Math.max(b.h, o.h) * 0.45);
    let target = peers.map((o) => o.base).sort((a, c) => a - c)[Math.floor(peers.length / 2)];
    if (opts.lines?.length) {
      const gap = opts.lines.length > 1 ? opts.lines[1] - opts.lines[0] : 0.034;
      const near = opts.lines.reduce((a, l) => (Math.abs(l - target) < Math.abs(a - target) ? l : a), opts.lines[0]);
      if (Math.abs(near - target) < gap * 0.4 && b.h < gap * 1.8) target = near - gap * 0.08;
    }
    let dy = target - b.base;
    if (Math.abs(dy) > b.h * 0.6) dy = 0;
    const m: Mat = [b.mat[0], b.mat[1], b.mat[2], b.mat[3], b.mat[4], b.mat[5] + dy];
    const moved = Math.abs(dy) > 0.0004 || b.mat[1] !== 0;
    const placed = b.w.idx.map((i) => (moved ? transformStroke(strokes[i], m, ratio) : strokes[i]));
    // then each letter on its own (in page widths: y × ratio)
    const nice = beautifyLetters(
      placed.map((s) => smoothPts(s.pts).map(([x, y, p]) => [x, y * ratio, p] as P3)),
      b.base + dy,
    );
    b.w.idx.forEach((i, k) => {
      next[i] = { ...placed[k], pts: nice[k].map(([x, y, p]) => [x, y / ratio, p] as P3) };
      changed = true;
    });
  }
  return changed ? next : null;
}
