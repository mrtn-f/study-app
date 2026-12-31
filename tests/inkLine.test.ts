import { describe, expect, it } from 'vitest';
import { fillLine, forward, inkPaths, steadyPts } from '../src/lib/inkRender';
import { aheadOf, Stabilizer, type P3 } from '../src/lib/inkGeom';
import type { InkStroke } from '../src/types';

const outline = (line: number[][], r: number) => {
  const out: number[][] = [];
  fillLine({ moveTo: (x: number, y: number) => void out.push([x, y]), lineTo: (x: number, y: number) => void out.push([x, y]), closePath: () => {} }, line, r);
  return out;
};
/** how often the outline goes around a point: 0 = the canvas leaves it empty */
const around = (o: number[][], x: number, y: number) => {
  let w = 0;
  o.forEach((a, i) => {
    const b = o[(i + 1) % o.length];
    const side = (b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1]);
    if (a[1] <= y && b[1] > y && side > 0) w++;
    else if (a[1] > y && b[1] <= y && side < 0) w--;
  });
  return w;
};
const distance = (line: number[][], x: number, y: number) =>
  Math.min(...line.slice(1).map((b, i) => {
    const a = line[i], dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
  }));

/** the pen goes up and down at a steady pace and turns sharply */
const zigzag = (n: number, step = 0.004): P3[] =>
  Array.from({ length: n }, (_, i) => {
    const k = i % 20;
    return [0.1 + i * 0.0012, 0.2 + (k < 10 ? k : 20 - k) * step, 0.5];
  });

describe('lines without gaps', () => {
  it('covers every spot of the line, also in tight turns and where it crosses itself', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 60; run++) {
      const r = 1 + rnd() * 6;
      let a = rnd() * 6, x = 0, y = 0;
      const line = Array.from({ length: 30 }, () => {
        a += (rnd() - 0.5) * (rnd() < 0.2 ? 6.2 : 0.8);
        const d = 0.05 + rnd() * 8;
        return [(x += Math.cos(a) * d), (y += Math.sin(a) * d)];
      });
      const o = outline(line, r);
      for (let i = 0; i < 300; i++) {
        const c = line[Math.floor(rnd() * line.length)];
        const q = [c[0] + (rnd() - 0.5) * 3 * r, c[1] + (rnd() - 0.5) * 3 * r];
        const d = distance(line, q[0], q[1]);
        if (d < r * 0.985) expect(around(o, q[0], q[1]), `run ${run}`).not.toBe(0);
        if (d > r * 1.2) expect(around(o, q[0], q[1]), `run ${run}`).toBe(0);
      }
    }
  });
  it('gives the canvases a line to fill for the fineliner and the ballpoint', () => {
    for (const pen of ['fineliner', 'ballpoint'] as const) {
      const s: InkStroke = { tool: 'pen', pen, color: '#000', width: 0.004, pts: zigzag(80) };
      expect(inkPaths(s, 1.4)[0].line!.length).toBeGreaterThan(20);
    }
  });
});

describe('what is written stays as it is', () => {
  it('shows nothing ahead of the pen where it slows down or turns', () => {
    const on: P3[] = Array.from({ length: 10 }, (_, i) => [0.1 + i * 0.002, 0.2, i * 4]);
    const next: P3[] = [[0.122, 0.2, 40], [0.124, 0.2, 44]];
    expect(aheadOf(on, next, 0.01, 1.4)).toHaveLength(2);
    // never further than the line is wide
    const near = aheadOf(on, next, 0.003, 1.4);
    expect(near[near.length - 1][0] - on[9][0]).toBeLessThanOrEqual(0.0030001);
    const slower: P3[] = on.map((q, i) => [i > 6 ? 0.1 + 6 * 0.002 + (i - 6) * 0.0006 : q[0], 0.2, q[2]]);
    expect(aheadOf(slower, next, 0.01, 1.4)).toEqual([]);
    const turned: P3[] = on.map((q, i) => [q[0], i > 6 ? 0.2 + (i - 6) * 0.003 : 0.2, q[2]]);
    expect(aheadOf(turned, next, 0.01, 1.4)).toEqual([]);
  });
  it('light smoothing calms a shaky line, reaches the pen and keeps the tips', () => {
    const calmed = (pts: P3[]) => {
      const st = new Stabilizer(0.25);
      const out = pts.map((q, i) => st.push(q[0], q[1], q[2], i * 4));
      return [...out, ...st.finish(...pts[pts.length - 1])];
    };
    const shaky: P3[] = Array.from({ length: 60 }, (_, i) => [0.1 + i * 0.002, 0.2 + (i % 2 ? 0.0004 : -0.0004), 0.5]);
    const out = calmed(shaky);
    const wobble = (l: P3[]) => Math.max(...l.slice(8, -8).map((q) => Math.abs(q[1] - 0.2)));
    expect(wobble(out)).toBeLessThan(wobble(shaky) / 3);
    expect(out[out.length - 1].slice(0, 2)).toEqual(shaky[59].slice(0, 2));
    const z = zigzag(80);
    expect(Math.max(...calmed(z).map((q) => q[1]))).toBeCloseTo(Math.max(...z.map((q) => q[1])), 3);
  });
  it('keeps the tip of a letter when points are thinned out', () => {
    const pts = zigzag(80, 0.0021).map(([x, y, p]) => [x * 1000, y * 1400, p]);
    const top = Math.max(...pts.map((q) => q[1]));
    // a corner as sharp as a needle: it may get a little rounder, by less than a third of the line's width
    expect(top - Math.max(...steadyPts(pts, 4).map((q) => q[1]))).toBeLessThan(4 / 3);
  });
  it('a line hardly moves once the pen is past it', () => {
    const pts = zigzag(90);
    const at = (n: number) => inkPaths({ tool: 'pen', pen: 'fineliner', color: '#000', width: 0.004, pts: pts.slice(0, n) }, 1.4, true)[0].line!;
    const end = at(90);
    for (let n = 30; n < 85; n += 3) {
      const tip = pts[n - 1];
      for (const q of at(n)) if (Math.hypot(q[0] - tip[0] * 1000, q[1] - tip[1] * 1400) > 8) expect(distance(end, q[0], q[1])).toBeLessThan(0.8);
    }
  });
});

describe('the small steps back of a fast Pencil', () => {
  /** every fourth sample lies behind the one before, as on the iPad */
  const steps = (gap: number): P3[] => {
    const on: P3[] = Array.from({ length: 80 }, (_, i) => [100 + i * gap, 200 + i * gap * 0.4, 0.2 + 0.05 * Math.sin(i / 5)]);
    return on.map((q, i) => (i % 4 === 0 && i ? [on[i - 1][0] - gap * 0.5, on[i - 1][1] - gap * 0.2, q[2]] : q));
  };
  it('are taken out, real turns stay', () => {
    const out = forward(steps(5));
    expect(out.every((q, i) => !i || q[0] > out[i - 1][0])).toBe(true);
    const z = zigzag(80).map(([x, y, p]) => [x * 1000, y * 1000, p]);
    expect(forward(z)).toEqual(z);
  });
  it('never make a line pinch off or bead, whatever the pen', () => {
    for (const pen of ['fountain', 'brush', 'pencil'] as const)
      for (const gap of [2, 4, 7]) {
        const pts = steps(gap).map(([x, y, p]) => [x / 1000, y / 1400, p] as P3);
        const l = inkPaths({ tool: 'pen', pen, color: '#000', width: 0.0042, pts }, 1.4)[0].line!;
        const mid = l.slice(Math.floor(l.length * 0.2), Math.floor(l.length * 0.8));
        for (let i = 1; i < mid.length; i++) {
          expect(mid[i][0], `${pen} ${gap}`).toBeGreaterThan(mid[i - 1][0]);
          expect(Math.abs(mid[i][2] / mid[i - 1][2] - 1), `${pen} ${gap}`).toBeLessThan(0.1);
        }
        const o = outline(l, 0);
        for (const [x, y, r] of mid) for (const k of [-0.8, 0, 0.8]) expect(around(o, x - 0.37 * r * k, y + 0.93 * r * k)).not.toBe(0);
      }
  });
});
