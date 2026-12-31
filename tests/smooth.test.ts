import { describe, expect, it, vi } from 'vitest';
import type { InkStroke } from '../src/types';
import { fillLine, inkPaths, paintLive } from '../src/lib/inkRender';
import { band, inkBusy, runOn, startOf, unband } from '../src/lib/pinch';
import { writing } from '../src/lib/penGuard';
import { compare } from '../src/native/smooth';
import { parsePrefs } from '../src/components/notebook/inkPrefs';

/** a wavy line like handwriting, `n` points long */
const wave = (n: number, pen: InkStroke['pen']): InkStroke => ({
  tool: 'pen', pen, color: '#000', width: 0.003,
  pts: Array.from({ length: n }, (_, k) => [0.1 + k * 0.002 - Math.sin(k / 3) * 0.004, 0.2 - (1 - Math.cos(k / 3)) * 0.005, 0.45 + 0.2 * Math.sin(k / 3)]),
});
const nums = (d: string) => (d.match(/-?[\d.]+/g) ?? []).map(Number);

describe('the line under the pen', () => {
  it('is drawn with the same shape as the finished stroke', () => {
    const drawn: number[] = [];
    // even pens are one outline to fill
    vi.stubGlobal('Path2D', class { moveTo(...n: number[]) { drawn.push(...n); } lineTo(...n: number[]) { drawn.push(...n); } closePath() {} });
    const ctx = new Proxy({}, { get: (_, k) => (k === 'moveTo' || k === 'quadraticCurveTo' ? (...n: number[]) => drawn.push(...n) : () => {}), set: () => true }) as unknown as CanvasRenderingContext2D;
    for (const pen of ['fountain', 'ballpoint', 'fineliner', 'brush', 'pencil'] as const) {
      drawn.length = 0;
      paintLive(ctx, wave(50, pen), 1.414);
      const p = inkPaths(wave(50, pen), 1.414)[0];
      const done = p.line ? [] : nums(p.d);
      const add = (...n: number[]) => void done.push(...n);
      if (p.line) fillLine({ moveTo: add, lineTo: add, closePath: () => {} }, p.line, p.width! / 2);
      expect(drawn.length, pen).toBe(done.length);
      expect(Math.max(...done.map((v, i) => Math.abs(v - drawn[i]))), pen).toBeLessThan(0.011); // the path is rounded to 0.01
    }
    vi.unstubAllGlobals();
  });
  it('does not move the ink that is already there', () => {
    // the beginning of the outline (the first points of one side) stays put while the pen goes on
    for (const pen of ['fountain', 'ballpoint', 'fineliner'] as const) {
      const a = nums(inkPaths(wave(60, pen), 1.414, true)[0].d), b = nums(inkPaths(wave(61, pen), 1.414, true)[0].d);
      const far = Math.max(...a.slice(0, 40).map((v, i) => Math.abs(v - b[i])));
      expect(far, pen).toBeLessThan(0.1); // of 1000 across the page
    }
  });
});

describe('zoom', () => {
  it('keeps the spot under the fingers exactly there', () => {
    for (const s of [0.4, 1, 1.7, 3.2]) {
      const m = startOf([312, 845], [300, 410], s);
      expect(m.x + s * 312).toBeCloseTo(300, 9);
      expect(m.y + s * 845).toBeCloseTo(410, 9);
    }
  });
  it('is exact inside the limits and gives way softly past them', () => {
    expect(band(1.37, 0.5, 4)).toBe(1.37);
    expect(band(8, 0.5, 4)).toBeGreaterThan(4);
    expect(band(8, 0.5, 4)).toBeLessThan(5);
    expect(band(0.25, 0.5, 4)).toBeLessThan(0.5);
    for (const raw of [0.3, 1, 4.5, 9]) expect(unband(band(raw, 0.5, 4), 0.5, 4)).toBeCloseTo(raw, 6);
  });
  it('runs on after a flick, not after fingers that rested', () => {
    const flick: [number, number, number][] = [0, 16, 32, 48].map((t) => [t, 100, 500 - t * 2]);
    const [x, y] = runOn(flick, 50);
    expect(Math.abs(x)).toBeLessThan(1);
    expect(y).toBeLessThan(-20);
    expect(runOn(flick, 400).map(Math.abs)).toEqual([0, 0]);
  });
});

describe('saving waits for the pen', () => {
  it('while it is down and for a moment after', () => {
    inkBusy.pen = true;
    expect(writing()).toBe(true);
    inkBusy.pen = false;
    inkBusy.last = performance.now();
    expect(writing()).toBe(true);
    inkBusy.last = performance.now() - 1000;
    expect(writing()).toBe(false);
  });
});

describe('what glides after a tap', () => {
  type El = { parentElement: El | null; isConnected: boolean };
  const el = (up: El | null, on = true) => ({ parentElement: up, isConnected: on }) as unknown as HTMLElement;
  const box = (x: number, y: number) => ({ x, y, w: 100, h: 40 });
  it('rows below an opened folder move, its files are new, the row itself stays', () => {
    const list = el(null), folder = el(list as any), below = el(list as any), file = el(list as any), label = el(folder as any), inside = el(below as any);
    const before = new Map([[list, box(0, 0)], [folder, box(0, 0)], [below, box(0, 40)], [inside, box(5, 45)]]);
    const after = new Map([[list, box(0, 0)], [folder, box(0, 0)], [file, box(0, 40)], [below, box(0, 80)], [label, box(5, 5)], [inside, box(5, 85)]]);
    const c = compare(before, after, (x) => x === label);
    expect(c.added).toEqual([file]);
    expect(c.moved).toEqual([{ el: below, dx: 0, dy: -40 }]); // what is inside goes with it
    expect(c.gone).toEqual([]);
  });
  it('a removed thing goes as one', () => {
    const list = el(null), row = el(null, false), name = el(row as any, false);
    expect(compare(new Map([[list, box(0, 0)], [row, box(0, 0)], [name, box(0, 0)]]), new Map([[list, box(0, 0)]])).gone).toEqual([row]);
  });
});

describe('tidying handwriting', () => {
  it('is off on the iPad until it is switched on there, and as before on the Mac', () => {
    const old = JSON.stringify({ pen: 'brush', tidy: true });
    expect(parsePrefs(old, true).tidy).toBe(false);
    expect(parsePrefs(JSON.stringify({ tidy: true, tidySet: true }), true).tidy).toBe(true);
    expect(parsePrefs(old, false).tidy).toBe(true);
    expect(parsePrefs(undefined, false).tidy).toBe(true);
  });
});
