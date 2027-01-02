/*
 * The way a link takes in the PDF workspace (components/pdf/LinkLayer.tsx): around the boxes between its two ends, on
 * the shortest way, with soft bends. Pure (tests/linkRoute.test.ts). Worked out for every frame of a drag, so only boxes
 * that are really in the way are looked at.
 */
export interface RBox {
  id: string;
  l: number;
  t: number;
  r: number;
  b: number;
}
/** where a link may leave its box: a point on the edge and the way out */
export interface Port {
  x: number;
  y: number;
  nx: number;
  ny: number;
}
export type Pt = [number, number];
export interface Route {
  a: Port;
  b: Port;
  /** the bends between the ends */
  pts: Pt[];
  /** which corners it goes around: the same key = the same way, only moved */
  key: string;
}

/** how far a link stays away from a box at its corners, and the least distance it keeps */
const AWAY = 14;
const LEAST = 4;

/** does the line from p to q come closer than `m` to the box? */
export function crosses(p: Pt, q: Pt, b: RBox, m = LEAST): boolean {
  const l = b.l - m, r = b.r + m, t = b.t - m, o = b.b + m;
  const px = p[0], py = p[1], qx = q[0], qy = q[1];
  if ((px <= l && qx <= l) || (px >= r && qx >= r) || (py <= t && qy <= t) || (py >= o && qy >= o)) return false;
  const dx = qx - px, dy = qy - py;
  let t0 = 0, t1 = 1;
  if (dx) {
    const u = (l - px) / dx, v = (r - px) / dx;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
  }
  if (dy) {
    const u = (t - py) / dy, v = (o - py) / dy;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
  }
  return t0 < t1;
}
const clear = (p: Pt, q: Pt, boxes: RBox[], m = LEAST) => !boxes.some((b) => crosses(p, q, b, m));
const dist = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** the four places a link can leave a box, its middle of each side turned a little towards where it goes */
export function ports(b: { l: number; t: number; r: number; b: number }, to: Pt): Port[] {
  const w = b.r - b.l, h = b.b - b.t;
  const along = (lo: number, hi: number, v: number) => (lo + hi) / 2 + Math.max(-1, Math.min(1, (v - (lo + hi) / 2) / 400)) * Math.max(0, (hi - lo) / 2 - 14);
  const x = along(b.l, b.r, to[0]), y = along(b.t, b.b, to[1]);
  if (w < 2 && h < 2) return [{ x: b.l, y: b.t, nx: to[0] >= b.l ? 1 : -1, ny: 0 }];
  return [
    { x: b.r, y, nx: 1, ny: 0 },
    { x: b.l, y, nx: -1, ny: 0 },
    { x, y: b.b, nx: 0, ny: 1 },
    { x, y: b.t, nx: 0, ny: -1 },
  ];
}

/**
 * The shortest way from one of `A` to one of `B` that touches none of `boxes` (the boxes of the two ends are among them, so it
 * doesn't run through those either). `was` = the key it had a moment ago: that way is kept until another one is clearly shorter.
 * null = there is no way.
 */
export function route(A: Port[], B: Port[], boxes: RBox[], was = ''): Route | null {
  const old = new Set(was.split('|'));
  const near = new Set<RBox>();
  for (let round = 0; round < 9; round++) {
    const way = shortest(A, B, [...near], boxes, old);
    if (!way) return null;
    const line: Pt[] = [[way.a.x, way.a.y], ...way.pts, [way.b.x, way.b.y]];
    let more = false;
    for (const b of boxes) if (!near.has(b) && line.some((p, i) => i > 0 && i < line.length - 2 && crosses(p, line[i + 1], b))) more = !!near.add(b);
    if (!more) return way;
  }
  return null;
}

function shortest(A: Port[], B: Port[], near: RBox[], all: RBox[], old: Set<string>): Route | null {
  interface N {
    p: Pt;
    id: string;
    cost: number;
    from: N | null;
    /** a corner: which way it points away from its box */
    sx: number;
    sy: number;
    done: boolean;
    /** at least this far from the nearest end */
    left: number;
  }
  const out = (q: Port): Pt => [q.x + q.nx * AWAY, q.y + q.ny * AWAY];
  const free = (q: Port) => !all.some((b) => inside(out(q), b));
  const nodes: N[] = [];
  const add = (p: Pt, id: string, sx = 0, sy = 0) => nodes.push({ p, id, sx, sy, cost: Infinity, from: null, done: false, left: 0 });
  A.forEach((q, i) => free(q) && add(out(q), `a${i}`));
  const starts = nodes.length;
  B.forEach((q, i) => free(q) && add(out(q), `b${i}`));
  const ends = nodes.length;
  if (!starts || ends === starts) return null;
  for (const b of near)
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        const p: Pt = [sx < 0 ? b.l - AWAY : b.r + AWAY, sy < 0 ? b.t - AWAY : b.b + AWAY];
        if (!all.some((o) => inside(p, o))) add(p, `${b.id}${sx < 0 ? 'l' : 'r'}${sy < 0 ? 't' : 'b'}`, sx, sy);
      }
  for (const n of nodes) {
    n.left = Infinity;
    for (let i = starts; i < ends; i++) n.left = Math.min(n.left, dist(n.p, nodes[i].p) * 0.93);
  }
  // the sides are not all alike: the one it used a moment ago is a little nearer
  for (let i = 0; i < starts; i++) nodes[i].cost = old.has(nodes[i].id) ? 0 : 14;
  /** a tight string only passes along a corner, never straight towards its box or away from it */
  const along = (n: N, dx: number, dy: number) => !n.sx || dx * n.sx * dy * n.sy <= 0;
  for (;;) {
    let n: N | null = null;
    for (const x of nodes) if (!x.done && x.cost + x.left < (n ? n.cost + n.left : Infinity)) n = x;
    if (!n) return null;
    n.done = true;
    const at = nodes.indexOf(n);
    if (at >= starts && at < ends) {
      const pts: Pt[] = [], ids: string[] = [];
      for (let x: N | null = n; x; x = x.from) pts.unshift(x.p), ids.unshift(x.id);
      return { a: A[+ids[0].slice(1)], b: B[+ids[ids.length - 1].slice(1)], pts, key: ids.join('|') };
    }
    for (const x of nodes) {
      if (x.done) continue;
      const dx = x.p[0] - n.p[0], dy = x.p[1] - n.p[1];
      if (!along(n, dx, dy) || !along(x, dx, dy)) continue;
      const c = n.cost + Math.hypot(dx, dy) * (old.has(x.id) && old.has(n.id) ? 0.93 : 1) + 6;
      if (c < x.cost && clear(n.p, x.p, near)) (x.cost = c), (x.from = n);
    }
  }
}
const inside = (p: Pt, b: RBox, m = LEAST) => p[0] > b.l - m && p[0] < b.r + m && p[1] > b.t - m && p[1] < b.b + m;

/** a piece of a smooth line: two handles and where it ends */
export type Seg = [Pt, Pt, Pt];
/**
 * The way drawn as one flowing curve. The calmest line that touches nothing wins: first a single curve from box to box, then one
 * that bends at a corner, then the whole way past its corners, pulled tighter until it is free. `self` = the boxes of its two ends.
 */
export function flow(w: Route, boxes: RBox[], self: RBox[]): Seg[] {
  const a: Pt = [w.a.x, w.a.y], b: Pt = [w.b.x, w.b.y];
  const corners = w.pts.slice(1, -1);
  const line = [a, ...w.pts, b];
  const long = line.reduce((n, p, i) => n + (i ? dist(line[i - 1], p) : 0), 0);
  // only what lies around the way can be touched
  const room = long * 0.35 + 40;
  const l = Math.min(...line.map((p) => p[0])) - room, r = Math.max(...line.map((p) => p[0])) + room;
  const t = Math.min(...line.map((p) => p[1])) - room, o = Math.max(...line.map((p) => p[1])) + room;
  const near = boxes.filter((q) => q.l < r && q.r > l && q.t < o && q.b > t);
  const tries: { segs: Seg[]; cost: number }[] = single(a, b, w);
  for (const c of corners) for (const tight of [1, 0.7, 0.45]) tries.push({ segs: bends([a, c, b], w, tight), cost: 30 });
  if (corners.length > 1) for (const tight of [1, 0.7, 0.45]) tries.push({ segs: bends([a, ...corners, b], w, tight), cost: 30 * corners.length });
  for (const x of tries) x.cost += unrest(along(a, x.segs, 14), long);
  tries.sort((x, y) => x.cost - y.cost);
  for (const { segs } of tries) if (isFree(a, segs, near, self)) return segs;
  const last = bends([a, ...corners, b], w, 0.25);
  return isFree(a, last, near, self) ? last : bends([a, ...w.pts, b], w, 0.35);
}
/** one curve with two handles of every sensible length; where a right angle would need a hook, it leaves the box at a slant */
function single(a: Pt, b: Pt, w: Route): { segs: Seg[]; cost: number }[] {
  const d = dist(a, b);
  const slants = (q: Port, to: Pt) => {
    const side = Math.sign(q.nx * (to[1] - q.y) - q.ny * (to[0] - q.x)) || 1;
    return [0, 30, 55, 75].map((deg) => {
      const v = (deg * Math.PI * side) / 180;
      return { x: q.nx * Math.cos(v) - q.ny * Math.sin(v), y: q.nx * Math.sin(v) + q.ny * Math.cos(v), deg };
    });
  };
  const sb = slants(w.b, a);
  return slants(w.a, b).flatMap((u) =>
    sb.flatMap((v) =>
      [0.12, 0.24, 0.4, 0.6].flatMap((m) =>
        [0.12, 0.24, 0.4, 0.6].map((n) => ({
          segs: [[[a[0] + u.x * d * m, a[1] + u.y * d * m], [b[0] + v.x * d * n, b[1] + v.y * d * n], b] as Seg],
          cost: (u.deg + v.deg) * 1.3,
        })),
      ),
    ),
  );
}
/** how restless a line looks: all its turns in degrees, its sharpest bend, each time it changes sides, and a detour */
export function unrest(pts: Pt[], long: number): number {
  let turn = 0, sharp = 0, sides = 0, side = 0, len = 0;
  for (let i = 1; i < pts.length; i++) {
    const u: Pt = [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]];
    const lu = Math.hypot(...u);
    len += lu;
    const q = pts[i + 1];
    if (!q) break;
    const v: Pt = [q[0] - pts[i][0], q[1] - pts[i][1]];
    const t = (Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]) * 180) / Math.PI;
    turn += Math.abs(t);
    sharp = Math.max(sharp, Math.abs(t) / Math.max(6, (lu + Math.hypot(...v)) / 2));
    if (Math.abs(t) > 1.5) {
      if (side && Math.sign(t) !== side) sides++;
      side = Math.sign(t);
    }
  }
  return turn + sharp * 22 + sides * 20 + Math.max(0, len / (long || 1) - 1) * 160;
}
function bends(p: Pt[], w: Route, tight: number): Seg[] {
  const reach = (d: number) => Math.max(18, Math.min(140, d * 0.42)) * tight;
  // which way the line runs at each point, and on through it
  const dir = p.map((q, i): Pt => {
    if (!i) return [w.a.nx, w.a.ny];
    if (i === p.length - 1) return [-w.b.nx, -w.b.ny];
    const u = dist(p[i - 1], q) || 1, v = dist(q, p[i + 1]) || 1;
    const t: Pt = [(q[0] - p[i - 1][0]) / u + (p[i + 1][0] - q[0]) / v, (q[1] - p[i - 1][1]) / u + (p[i + 1][1] - q[1]) / v];
    const n = Math.hypot(...t) || 1;
    return [t[0] / n, t[1] / n];
  });
  return p.slice(1).map((q, i): Seg => {
    const k = Math.min(reach(dist(p[i], q)), dist(p[i], q) * (p.length > 2 ? 0.5 : 9));
    return [[p[i][0] + dir[i][0] * k, p[i][1] + dir[i][1] * k], [q[0] - dir[i + 1][0] * k, q[1] - dir[i + 1][1] * k], q];
  });
}
/** points all along a smooth line */
export const along = (a: Pt, segs: Seg[], n = 20): Pt[] => segs.flatMap(([c1, c2, q], i) => onCurve(i ? segs[i - 1][2] : a, c1, c2, q, n).slice(i ? 1 : 0));
const isFree = (a: Pt, segs: Seg[], boxes: RBox[], self: RBox[]) => {
  const pts = along(a, segs);
  return !over(pts, boxes) && !over(pts, self, -1);
};
const f = (n: number) => n.toFixed(1);
export const flowPath = (a: Pt, segs: Seg[]) => `M${f(a[0])} ${f(a[1])}${segs.map((s) => `C${s.map((q) => `${f(q[0])} ${f(q[1])}`).join(' ')}`).join('')}`;

/** `n` + 1 points along a line, evenly spaced: two ways of the same link can then glide into each other */
export function spread(pts: Pt[], n = 40): Pt[] {
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + dist(pts[i - 1], pts[i]));
  const all = len[len.length - 1];
  const out: Pt[] = [];
  for (let k = 0, i = 1; k <= n; k++) {
    const at = (all * k) / n;
    while (i < pts.length - 1 && len[i] < at) i++;
    const s = len[i] - len[i - 1];
    const u = s ? (at - len[i - 1]) / s : 0;
    out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * u, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * u]);
  }
  return out;
}
/** points on a curve with two handles */
export const onCurve = (a: Pt, c1: Pt, c2: Pt, b: Pt, n = 24): Pt[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t;
    const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return [k[0] * a[0] + k[1] * c1[0] + k[2] * c2[0] + k[3] * b[0], k[0] * a[1] + k[1] * c1[1] + k[2] * c2[1] + k[3] * b[1]];
  });
export const polyline = (pts: Pt[]) => `M${pts.map((p) => `${f(p[0])} ${f(p[1])}`).join('L')}`;
/** is any part of a line over a box? */
export const over = (pts: Pt[], boxes: RBox[], m = 2) => boxes.some((b) => pts.some((p, i) => i > 0 && crosses(pts[i - 1], p, b, m)));
