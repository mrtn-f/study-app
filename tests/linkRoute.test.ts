import { describe, expect, it } from 'vitest';
import { along, crosses, flow, flowPath, over, ports, route, spread, type Pt, type RBox } from '../src/lib/linkRoute';

const box = (id: string, l: number, t: number, w = 200, h = 100): RBox => ({ id, l, t, r: l + w, b: t + h });
const go = (a: RBox, b: RBox, others: RBox[], was = '') => route(ports(a, [(b.l + b.r) / 2, (b.t + b.b) / 2]), ports(b, [(a.l + a.r) / 2, (a.t + a.b) / 2]), [a, b, ...others], was);
const line = (r: NonNullable<ReturnType<typeof route>>): Pt[] => [[r.a.x, r.a.y], ...r.pts, [r.b.x, r.b.y]];

describe('links run around the boxes', () => {
  const a = box('a', 0, 0), b = box('b', 700, 0);
  it('goes past a box in the middle, on the nearer side', () => {
    const r = go(a, b, [box('m', 350, -20, 200, 300)])!;
    expect(over(line(r).slice(1, -1), [a, b, box('m', 350, -20, 200, 300)])).toBe(false);
    expect(Math.min(...r.pts.map((p) => p[1]))).toBeLessThan(-20);
  });
  it('the drawn bends stay off the box too', () => {
    const m = box('m', 350, -20, 200, 300);
    const r = go(a, b, [m])!;
    const segs = flow(r, [m], [a, b]);
    expect(over(along([r.a.x, r.a.y], segs), [m], 0)).toBe(false);
    expect(over(along([r.a.x, r.a.y], segs), [a, b], -1)).toBe(false);
    expect(flowPath([r.a.x, r.a.y], segs)).toMatch(/^M200\.0 \S+C/);
    expect(crosses([0, 0], [1000, 0], m)).toBe(true);
  });
  it('a bend is one flowing curve: the line comes out of a corner the way it went in', () => {
    const r = go(a, b, [box('m', 350, -20, 200, 300)])!;
    const segs = flow(r, [], []);
    for (let i = 1; i < segs.length; i++) {
      const [, c2, p] = segs[i - 1], c1 = segs[i][0];
      const u = [p[0] - c2[0], p[1] - c2[1]], v = [c1[0] - p[0], c1[1] - p[1]];
      expect(Math.abs(u[0] * v[1] - u[1] * v[0]) / (Math.hypot(...u) * Math.hypot(...v))).toBeLessThan(0.001);
    }
  });
  it('threads its way through several boxes', () => {
    const wall = [box('m1', 350, -300, 100, 380), box('m2', 520, 20, 100, 400), box('m3', 350, 110, 100, 300)];
    const r = go(a, b, wall)!;
    expect(over(line(r).slice(1, -1), wall)).toBe(false);
  });
  it('says there is no way when a box is surrounded', () => {
    const ring = [box('t', 600, -60, 400, 50), box('u', 600, 110, 400, 50), box('l', 640, -20, 50, 150), box('r', 910, -20, 50, 150)];
    expect(go(a, b, ring)).toBeNull();
  });
  it('keeps its way until the other one is clearly shorter', () => {
    const at = (y: number) => box('m', 350, y, 200, 300);
    const up = go(a, b, [at(-95)])!;
    const down = go(a, b, [at(-105)])!;
    expect(up.key).not.toBe(down.key);
    expect(go(a, b, [at(-105)], up.key)!.key).toBe(up.key);
    expect(go(a, b, [at(-220)], up.key)!.key).not.toBe(up.key);
  });
  it('is quick enough for every frame of a drag', () => {
    const many = Array.from({ length: 120 }, (_, i) => box(`c${i}`, (i % 12) * 240, 200 + Math.floor(i / 12) * 140));
    const t = performance.now();
    for (let i = 0; i < 40; i++) go(many[i], many[119 - i], many.filter((_, k) => k !== i && k !== 119 - i));
    expect(performance.now() - t).toBeLessThan(1500);
  });
  it('spreads points evenly along a line', () => {
    const p = spread([[0, 0], [10, 0], [10, 30]], 4);
    expect(p).toEqual([[0, 0], [10, 0], [10, 10], [10, 20], [10, 30]]);
  });
});

describe('a link looks calm', () => {
  // the "why?" link of the sample PDF: a narrow lane between the cards on the left and the yellow one
  const left = box('left', -200, -100, 303, 282), group = box('group', -200, 210, 307, 250), yellow = box('yellow', 123, 326, 200, 76);
  const from = box('pink', -200, 498, 313, 90), to = box('top', 160, 0, 200, 68);
  const r = go(from, to, [left, group, yellow])!;
  const segs = flow(r, [left, group, yellow], [from, to]);
  const pts = along([r.a.x, r.a.y], segs);
  it('one curve is enough through a lane with room for it, and it touches nothing', () => {
    expect(segs).toHaveLength(1);
    expect(over(pts, [left, group, yellow])).toBe(false);
  });
  it('and it bends to each side once at most', () => {
    let sides = 0, side = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const c = (pts[i][0] - pts[i - 1][0]) * (pts[i + 1][1] - pts[i][1]) - (pts[i][1] - pts[i - 1][1]) * (pts[i + 1][0] - pts[i][0]);
      if (Math.abs(c) < 0.5) continue;
      if (side && Math.sign(c) !== side) sides++;
      side = Math.sign(c);
    }
    expect(sides).toBeLessThanOrEqual(1);
  });
});
