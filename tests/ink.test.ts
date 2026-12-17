import { describe, expect, it } from 'vitest';
import type { InkStroke } from '../src/types';
import { inkPaths } from '../src/lib/inkRender';
import { eraseSegments, lassoBox, lassoStrokes, matScaleRotate, recognizeShape, ruledLines, shapeFromDrag, Stabilizer, strokesHit, tidyWords, transformStroke, type Pt } from '../src/lib/inkGeom';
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
