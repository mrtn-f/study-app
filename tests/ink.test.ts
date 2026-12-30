import { describe, expect, it } from 'vitest';
import type { InkStroke } from '../src/types';
import { dotOutline, inkPaths, steadyPts } from '../src/lib/inkRender';
import { beautifyLetters, beautifyStroke, cornersOf, eraseSegments, evenShape, evenSpacing, lassoBox, lassoStrokes, matScaleRotate, recognizeShape, ruledLines, shapeFromDrag, Stabilizer, strokesHit, PenPressure, tidyWords, transformStroke, trimLift, type P3, type Pt } from '../src/lib/inkGeom';
import { hexToHsv, hsvToHex } from '../src/components/notebook/InkToolbar';
import { parsePrefs, DEFAULT_PREFS } from '../src/components/notebook/inkPrefs';

const line = (pts: [number, number][], extra: Partial<InkStroke> = {}): InkStroke => ({ tool: 'pen', color: '#000', width: 0.003, pts: pts.map(([x, y]) => [x, y, 0.5]), ...extra });
const R = 1.414;

describe('ink rendering', () => {
  it('draws pens as filled outlines, the highlighter and shapes as lines', () => {
    const pen = inkPaths(line([[0.1, 0.1], [0.2, 0.12], [0.3, 0.1]], { pen: 'fountain' }), R);
    expect(pen).toHaveLength(1);
    expect(pen[0].mode).toBe('fill');
    expect(pen[0].d.startsWith('M')).toBe(true);
    const mk = inkPaths({ ...line([[0.1, 0.1], [0.3, 0.1]]), tool: 'marker' }, R);
    expect(mk[0]).toMatchObject({ mode: 'stroke', blend: 'multiply', cap: 'butt' });
    const box = inkPaths(line([[0.1, 0.1], [0.3, 0.1], [0.3, 0.2], [0.1, 0.2]], { shape: 'rect', fill: true }), R);
    expect(box.map((p) => p.mode)).toEqual(['fill', 'stroke']);
    expect(box[1].d.endsWith('Z')).toBe(true);
    const arrow = inkPaths(line([[0.1, 0.1], [0.4, 0.1]], { shape: 'arrow' }), R);
    expect(arrow).toHaveLength(2);
  });
  it('caches per stroke object and gives a dot for a single tap', () => {
    const s = line([[0.5, 0.5], [0.5, 0.5]]);
    expect(inkPaths(s, R)).toBe(inkPaths(s, R));
    expect(inkPaths(s, R)[0].d.length).toBeGreaterThan(10);
  });
  it('draws a tap as a dot clearly wider than the line, but not the start of a stroke being drawn', () => {
    const size = 3.2;
    const dot = dotOutline([[500, 500, 0.2], [500.3, 500.3, 0.2]], size, 'ballpoint')!;
    const r = Math.hypot(dot[0][0] - 500.15, dot[0][1] - 500.15);
    expect(r).toBeGreaterThan(size * 0.75);
    expect(dotOutline([[500, 500], [520, 500]], size, 'ballpoint')).toBeNull();
  });
  it('calms the ballpoint: drops crowded samples, averages pressure, keeps the ends', () => {
    const pts = Array.from({ length: 200 }, (_, i) => [100 + i * 0.3, 200 + (i % 2) * 0.4, 0.5 + 0.4 * Math.sin(i * 2.3)]);
    const out = steadyPts(pts, 3);
    expect(out.length).toBeLessThan(100);
    expect(out[0].slice(0, 2)).toEqual(pts[0].slice(0, 2));
    expect(out[out.length - 1].slice(0, 2)).toEqual(pts[pts.length - 1].slice(0, 2));
    const sd = (ps: number[]) => Math.sqrt(ps.reduce((a, p) => a + (p - 0.5) ** 2, 0) / ps.length);
    expect(sd(out.map((q) => q[2]))).toBeLessThan(sd(pts.map((q) => q[2])) * 0.5);
  });
});

describe('beautifying letters', () => {
  type P = [number, number, number];
  it('spaces points evenly and keeps their number', () => {
    const pts: P[] = [[0, 0, 0.5], [0.001, 0, 0.5], [0.002, 0, 0.5], [0.01, 0, 0.5], [0.02, 0, 0.5]];
    const e = evenSpacing(pts);
    expect(e).toHaveLength(5);
    expect(e[2][0]).toBeCloseTo(0.01);
  });
  it('finds the corner of a V and straightens its wobbly sides', () => {
    const v: P[] = Array.from({ length: 60 }, (_, i) => {
      const t = i / 59;
      const x = t * 0.02, w = Math.sin(i * 1.7) * 0.0002;
      return [x, (t < 0.5 ? t * 0.04 : (1 - t) * 0.04) + w, 0.5];
    });
    const c = cornersOf(evenSpacing(v));
    expect(c.length).toBe(3);
    const out = beautifyStroke(v);
    expect(out).toHaveLength(60);
    // the first side is a straight line from the start to the corner
    const a = out[0], b = out[c[1]];
    for (const q of out.slice(1, c[1])) {
      const d = Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);
      expect(d).toBeLessThan(1e-9);
    }
  });
  it('rounds a lumpy loop towards an oval without shrinking it', () => {
    const o: P[] = Array.from({ length: 80 }, (_, i) => {
      const a = (i / 79) * Math.PI * 2;
      const r = 0.01 * (1 + 0.18 * Math.sin(a * 5));
      return [0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r, 0.5];
    });
    const spread = (pts: P[]) => {
      const rs = pts.map((q) => Math.hypot(q[0] - 0.5, q[1] - 0.5));
      const m = rs.reduce((x, y) => x + y, 0) / rs.length;
      return { m, sd: Math.sqrt(rs.reduce((x, y) => x + (y - m) ** 2, 0) / rs.length) };
    };
    const before = spread(o), after = spread(beautifyStroke(o));
    expect(after.sd).toBeLessThan(before.sd * 0.6);
    expect(after.m).toBeGreaterThan(before.m * 0.9);
  });
  it('turns a stray upright stroke towards the word’s slant and sets strokes on the baseline', () => {
    const up = (x: number, lean: number, bottom: number): P[] => Array.from({ length: 30 }, (_, i) => [x + (i / 29) * lean, bottom - 0.012 + (i / 29) * 0.012, 0.5]);
    // two upright, one leaning 20° to the right, ending a little above the baseline
    const letters = [up(0.1, 0, 0.3), up(0.11, 0, 0.3), up(0.12, -0.012 * Math.tan(0.35), 0.2985)];
    const out = beautifyLetters(letters, 0.3);
    const lean = (p: P[]) => Math.atan2(p[0][0] - p[p.length - 1][0], p[p.length - 1][1] - p[0][1]);
    expect(Math.abs(lean(out[2]))).toBeLessThan(Math.abs(lean(letters[2])) - 0.08);
    const bottom = Math.max(...out[2].map((q) => q[1]));
    expect(Math.abs(bottom - 0.3)).toBeLessThan(0.0006);
  });
});

describe('lasso', () => {
  const loop: Pt[] = [[0.1, 0.1], [0.3, 0.1], [0.3, 0.3], [0.1, 0.3]];
  it('picks whole strokes when only part of them is inside', () => {
    const half = line([[0.2, 0.2], [0.6, 0.2]]);
    const out = line([[0.5, 0.5], [0.7, 0.6]]);
    expect(lassoStrokes([half, out], loop)).toEqual([0]);
  });
  it('picks a stroke the loop only crosses', () => {
    const across = line([[0.05, 0.2], [0.4, 0.2]]);
    expect(lassoStrokes([across], [[0.15, 0.1], [0.2, 0.1], [0.2, 0.3], [0.15, 0.3]])).toEqual([0]);
  });
  it('picks a whole image when the loop touches a corner of it', () => {
    expect(lassoBox({ x: 0.25, y: 0.25, w: 0.4, h: 0.4 }, loop)).toBe(true);
    expect(lassoBox({ x: 0.5, y: 0.5, w: 0.2, h: 0.2 }, loop)).toBe(false);
    // the loop lies completely inside the image
    expect(lassoBox({ x: 0, y: 0, w: 0.9, h: 0.9 }, loop)).toBe(true);
  });
});

describe('erasers', () => {
  it('finds strokes along the eraser path, also on a fast swipe', () => {
    const a = line([[0.1, 0.5], [0.9, 0.5]]);
    expect(strokesHit([a], [0.5, 0.3], [0.5, 0.7], R, 0.005)).toEqual([0]);
    expect(strokesHit([a], [0.5, 0.3], [0.5, 0.4], R, 0.005)).toEqual([]);
    expect(strokesHit([{ ...a, tool: 'marker' }, a], [0.5, 0.3], [0.5, 0.7], R, 0.005, true)).toEqual([0]);
  });
  it('cuts a stroke into the pieces left and right of the segment eraser', () => {
    const a = line([[0.1, 0.5], [0.9, 0.5]], { pen: 'fountain' });
    const next = eraseSegments([a], [0.5, 0.45], [0.5, 0.55], R, 0.01)!;
    expect(next).toHaveLength(2);
    expect(next.every((s) => s.cut)).toBe(true);
    expect(Math.max(...next[0].pts.map((p) => p[0]))).toBeLessThan(0.5);
    expect(Math.min(...next[1].pts.map((p) => p[0]))).toBeGreaterThan(0.5);
    expect(eraseSegments([a], [0.5, 0.1], [0.5, 0.2], R, 0.01)).toBeNull();
  });
  it('keeps the points of handwriting it cuts, and the tapers of the ends it did not cut', () => {
    const pts: [number, number, number][] = Array.from({ length: 41 }, (_, i) => [0.1 + i * 0.02, 0.5 + 0.01 * Math.sin(i), 0.3 + (i % 5) * 0.1]);
    const a = { tool: 'pen' as const, pen: 'fountain' as const, color: '#000', width: 0.003, pts };
    const [l, r] = eraseSegments([a], [0.5, 0.4], [0.5, 0.6], R, 0.01)!;
    expect(l.cut).toBe('end');
    expect(r.cut).toBe('start');
    // every point but the new end is one of the stroke's own
    expect(l.pts.slice(0, -1).every((p) => pts.includes(p))).toBe(true);
    expect(r.pts.slice(1).every((p) => pts.includes(p))).toBe(true);
    // cutting the left piece again keeps the blunt end at the right
    const l2 = eraseSegments([l], [0.2, 0.4], [0.2, 0.6], R, 0.01)!.at(-1)!;
    expect(l2.cut).toBe(true);
  });
});

describe('shapes', () => {
  const circle = (n = 60): Pt[] => Array.from({ length: n + 1 }, (_, i) => [0.5 + Math.cos((i / n) * 6.283) * 0.1 + (i % 3) * 0.001, 0.5 + Math.sin((i / n) * 6.283) * 0.1]);
  it('recognises a wobbly line and snaps it level', () => {
    const pts: Pt[] = Array.from({ length: 30 }, (_, i) => [0.1 + i * 0.01, 0.4 + (i % 2) * 0.002 + i * 0.0003]);
    const fit = recognizeShape(pts)!;
    expect(fit.kind).toBe('line');
    expect(fit.pts[1][1]).toBeCloseTo(fit.pts[0][1], 5);
  });
  it('recognises a circle, a rectangle and a triangle', () => {
    expect(recognizeShape(circle())!.kind).toBe('ellipse');
    const rect: Pt[] = [];
    const corners: Pt[] = [[0.1, 0.1], [0.5, 0.1], [0.5, 0.3], [0.1, 0.3], [0.1, 0.1]];
    for (let k = 1; k < corners.length; k++) for (let i = 0; i < 15; i++) rect.push([corners[k - 1][0] + ((corners[k][0] - corners[k - 1][0]) * i) / 15, corners[k - 1][1] + ((corners[k][1] - corners[k - 1][1]) * i) / 15]);
    rect.push([0.1, 0.1]);
    expect(recognizeShape(rect)!.kind).toBe('rect');
    const tri: Pt[] = [];
    const tc: Pt[] = [[0.3, 0.1], [0.5, 0.4], [0.1, 0.4], [0.3, 0.1]];
    for (let k = 1; k < tc.length; k++) for (let i = 0; i < 15; i++) tri.push([tc[k - 1][0] + ((tc[k][0] - tc[k - 1][0]) * i) / 15, tc[k - 1][1] + ((tc[k][1] - tc[k - 1][1]) * i) / 15]);
    tri.push([0.3, 0.1]);
    expect(recognizeShape(tri)!.kind).toBe('triangle');
  });
  it('hold-to-shape (basic) only makes ovals, rectangles and triangles', () => {
    const loop = (cs: Pt[], jitter = 0): Pt[] => {
      const out: Pt[] = [];
      const c = [...cs, cs[0]];
      for (let k = 1; k < c.length; k++) for (let i = 0; i < 15; i++) out.push([c[k - 1][0] + ((c[k][0] - c[k - 1][0]) * i) / 15 + ((i * 7) % 3) * jitter, c[k - 1][1] + ((c[k][1] - c[k - 1][1]) * i) / 15]);
      out.push(cs[0]);
      return out;
    };
    // a wobbly, lumpy circle is a circle, not a pentagon
    const lumpy: Pt[] = Array.from({ length: 61 }, (_, i) => {
      const a = (i / 60) * 6.283, r = 0.1 * (1 + 0.07 * Math.sin(a * 5));
      return [0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r];
    });
    expect(recognizeShape(lumpy, { basic: true })!.kind).toBe('ellipse');
    // a pentagon becomes an oval too
    const penta = Array.from({ length: 5 }, (_, i) => [0.5 + Math.cos((i / 5) * 6.283) * 0.1, 0.5 + Math.sin((i / 5) * 6.283) * 0.1] as Pt);
    expect(recognizeShape(loop(penta), { basic: true })!.kind).toBe('ellipse');
    expect(recognizeShape(loop([[0.1, 0.1], [0.5, 0.12], [0.49, 0.3], [0.11, 0.31]], 0.002), { basic: true })!.kind).toBe('rect');
    // a turned rectangle stays turned
    const turned = recognizeShape(loop([[0.3, 0.1], [0.5, 0.3], [0.4, 0.4], [0.2, 0.2]]), { basic: true })!;
    expect(turned.kind).toBe('rect');
    expect(turned.pts[0][0]).not.toBeCloseTo(turned.pts[3][0], 2);
    expect(recognizeShape(loop([[0.3, 0.1], [0.5, 0.4], [0.1, 0.4]]), { basic: true })!.kind).toBe('triangle');
  });
  it('makes even shapes: an oval becomes a circle, a rectangle a square', () => {
    const c = evenShape('ellipse', recognizeShape(circle(), { basic: true })!.pts.map(([x, y]) => [x * 1.6, y] as Pt));
    const w = Math.max(...c.map((p) => p[0])) - Math.min(...c.map((p) => p[0])), h = Math.max(...c.map((p) => p[1])) - Math.min(...c.map((p) => p[1]));
    expect(w).toBeCloseTo(h, 5);
    const sq = evenShape('rect', [[0.1, 0.1], [0.5, 0.1], [0.5, 0.3], [0.1, 0.3]]);
    const side = (i: number) => Math.hypot(sq[(i + 1) % 4][0] - sq[i][0], sq[(i + 1) % 4][1] - sq[i][1]);
    expect(side(0)).toBeCloseTo(side(1), 6);
    expect(side(0)).toBeCloseTo(0.3, 6);
    // the first side keeps its direction (level)
    expect(sq[1][1]).toBeCloseTo(sq[0][1], 6);
  });
  it('leaves a scribble alone', () => {
    const z: Pt[] = Array.from({ length: 40 }, (_, i) => [0.1 + i * 0.01, 0.3 + (i % 2) * 0.08]);
    expect(recognizeShape(z)).toBeNull();
  });
  it('drags shapes, ⇧ makes them even', () => {
    expect(shapeFromDrag('rect', [0.1, 0.1], [0.3, 0.2])).toHaveLength(4);
    const sq = shapeFromDrag('rect', [0.1, 0.1], [0.3, 0.2], true);
    expect(sq[2][0] - sq[0][0]).toBeCloseTo(sq[2][1] - sq[0][1]);
    expect(shapeFromDrag('ellipse', [0, 0], [0.2, 0.2]).length).toBe(72);
  });
});

describe('transforms and smoothing', () => {
  it('moves, scales and rotates strokes (width scales too)', () => {
    const s = line([[0.1, 0.1], [0.2, 0.1]]);
    const moved = transformStroke(s, [1, 0, 0, 1, 0.1, 0.1 * R], R);
    expect(moved.pts[0][0]).toBeCloseTo(0.2);
    expect(moved.pts[0][1]).toBeCloseTo(0.2);
    const big = transformStroke(s, matScaleRotate(0.1, 0.1 * R, 2, 0), R);
    expect(big.width).toBeCloseTo(0.006);
    expect(big.pts[1][0]).toBeCloseTo(0.3);
    const rot = transformStroke(s, matScaleRotate(0.1, 0.1 * R, 1, Math.PI / 2), R);
    expect(rot.pts[1][0]).toBeCloseTo(0.1);
    expect(rot.pts[1][1] * R).toBeCloseTo(0.1 * R + 0.1);
  });
  it('the stabiliser lags behind the pen and catches up on lift', () => {
    const st = new Stabilizer(1);
    st.push(0, 0, 0.5, 0);
    const p = st.push(1, 0, 0.5, 8);
    expect(p[0]).toBeGreaterThan(0);
    expect(p[0]).toBeLessThan(0.3);
    const tail = st.finish(1, 0, 0.5);
    expect(tail[tail.length - 1][0]).toBe(1);
    const off = new Stabilizer(0);
    off.push(0, 0, 0.5, 0);
    expect(off.push(1, 0, 0.5, 8)[0]).toBe(1);
  });
  it('a pencil without a reading keeps the last pressure', () => {
    const p = new PenPressure();
    expect(p.next(0)).toEqual({ p: 0.5, first: false });
    expect(p.next(0.2)).toEqual({ p: 0.2, first: true });
    expect(p.next(0.3)).toEqual({ p: 0.3, first: false });
    expect(p.next(0).p).toBe(0.3);
  });
  it('drops the light hook a lifting pen leaves, and nothing else', () => {
    const w = 0.003;
    const body: P3[] = Array.from({ length: 20 }, (_, i) => [0.1 + i * 0.002, 0.1, 0.5]);
    const end = body[19];
    const hook: P3[] = [[end[0], end[1] + 0.001, 0.05], [end[0] - 0.0005, end[1] + 0.002, 0.02]];
    expect(trimLift([...body, ...hook], w, R)).toHaveLength(20);
    // straight on, still pressed, or longer than a hook: drawn on purpose
    expect(trimLift([...body, [end[0] + 0.001, end[1], 0.05], [end[0] + 0.002, end[1], 0.02]], w, R)).toHaveLength(22);
    expect(trimLift([...body, ...hook.map(([x, y]): P3 => [x, y, 0.45])], w, R)).toHaveLength(22);
    expect(trimLift([...body, [end[0], end[1] + 0.01, 0.05]], w, R)).toHaveLength(21);
  });
  it('a ballpoint line has one width to its end, also with a hook there', () => {
    const s = line([[0.1, 0.1], [0.12, 0.1], [0.14, 0.101], [0.16, 0.1], [0.18, 0.1], [0.1795, 0.102]], { pen: 'ballpoint' });
    const [path] = inkPaths(s, R);
    expect(path.mode).toBe('stroke');
    expect(path.cap).toBe('round');
    // and as wide while it is drawn as when it is finished
    expect(inkPaths(s, R, true)[0].width).toBe(path.width);
  });
  it('the eraser still finds a stroke after it was moved', () => {
    const s = line([[0.1, 0.1], [0.3, 0.1]]);
    expect(strokesHit([s], [0.2, 0.05], [0.2, 0.15], R, 0.005)).toEqual([0]);
    expect(strokesHit([s], [0.2, 0.4], [0.2, 0.5], R, 0.005)).toEqual([]);
    const moved = { ...s, pts: s.pts.map(([x, y, p]): [number, number, number] => [x, y + 0.35, p]) };
    expect(strokesHit([moved], [0.2, 0.4], [0.2, 0.5], R, 0.005)).toEqual([0]);
    expect(strokesHit([moved], [0.2, 0.05], [0.2, 0.15], R, 0.005)).toEqual([]);
  });
});

describe('tidying handwriting', () => {
  // a "word": letter-like zigzags along a line that rises 8°
  const word = (x0: number, y0: number, slope: number): InkStroke[] =>
    Array.from({ length: 4 }, (_, k) => {
      // two humps per letter, densely sampled like a real Pencil stroke
      const pts: [number, number][] = Array.from({ length: 40 }, (_, i) => {
        const x = x0 + k * 0.022 + i * 0.00045;
        return [x, (y0 + (x - x0) * slope - 0.006 * (1 - Math.cos((i / 39) * Math.PI * 4)) + ((i * 7) % 3) * 0.0002) / R];
      });
      return line(pts);
    });
  const angle = (strokes: InkStroke[]) => {
    const pts = strokes.flatMap((s) => s.pts.map(([x, y]) => [x, y * R]));
    const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    let sxy = 0, sxx = 0;
    for (const [x, y] of pts) (sxy += (x - mx) * (y - my)), (sxx += (x - mx) ** 2);
    return (Math.atan(sxy / sxx) * 180) / Math.PI;
  };
  it('levels a word that leans and keeps the point counts', () => {
    const w = word(0.2, 0.3, -Math.tan((8 * Math.PI) / 180));
    expect(Math.abs(angle(w))).toBeGreaterThan(6);
    const next = tidyWords(w, [0, 1, 2, 3], R)!;
    expect(next).not.toBeNull();
    expect(Math.abs(angle(next))).toBeLessThan(1.5);
    next.forEach((s, i) => expect(s.pts.length).toBe(w[i].pts.length));
  });
  it('sets a word close to a ruled line onto it', () => {
    const lines = ruledLines('lined', R);
    expect(lines.length).toBeGreaterThan(20);
    const target = lines[10];
    const w = word(0.2, target - 0.008, 0);
    const next = tidyWords(w, [0, 1, 2, 3], R, { lines })!;
    const bottoms = next.flatMap((s) => s.pts.map((p) => p[1] * R)).sort((a, b) => a - b);
    const base = bottoms[Math.floor(bottoms.length * 0.8)];
    expect(Math.abs(base - target)).toBeLessThan(0.006);
  });
  it('leaves drawings and shapes alone', () => {
    const big = line([[0.1, 0.1], [0.5, 0.5]]);
    expect(tidyWords([big], [0], R)).toBeNull();
    expect(tidyWords([line([[0.1, 0.1], [0.2, 0.1]], { shape: 'line' })], [0], R)).toBeNull();
  });
});

describe('colours and preferences', () => {
  it('converts hex ↔ hsv', () => {
    for (const c of ['#d6453d', '#2f6fdb', '#000000', '#ffffff', '#7ef0a8']) expect(hsvToHex(...hexToHsv(c))).toBe(c);
  });
  it('reads stored preferences safely', () => {
    expect(parsePrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('nonsense').pen).toBe('fountain');
    const p = parsePrefs(JSON.stringify({ penColors: ['#123456'], penSizes: [1] }));
    expect(p.penColors).toEqual(['#123456']);
    expect(p.penSizes).toHaveLength(3);
  });
});
