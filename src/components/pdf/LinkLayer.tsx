/*
 * The lines between things: links (ink links, item.wsLinks) and the thread from a picked excerpt to its passage. One
 * SVG over the PDF and the workspace; the ends follow their card / passage while either side scrolls or zooms. An end
 * that is out of sight sticks to the edge of its side with a small arrow. A tap on a line picks it: a small bar then
 * goes to either end, names, colours or removes it.
 *
 * The string in your hand (`hold` / `aim` / `drop`): while a link is being made its line hangs from the start to the
 * cursor like a cord, pulls towards a card or passage under it, and either lands (the new link then swings out) or
 * springs back. It is drawn outside React, frame by frame. A removed link is cut in the middle.
 *
 * A link that would cross a card takes the shortest way around it (lib/linkRoute.ts), worked out in the workspace's own
 * measure so scrolling and zooming don't change it. When its way changes it glides over from the old one (`shapes`).
 */
import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { Excerpt, LinkEnd, WsLink } from '../../types';
import { spotBox } from '../../lib/pdfDom';
import { LINK_COLORS } from '../../lib/pdfWorkspace';
import { calm } from '../../lib/motion';
import { along, flow, flowPath, onCurve, over, polyline, ports, route, spread, type Port, type Pt, type RBox, type Route, type Seg } from '../../lib/linkRoute';
import { Icon } from '../Icon';

export interface LineApi {
  update: () => void;
  /** take the string: from something, or its loose end only (from = null). `loose` (fingers): it hangs beside its start */
  hold: (s: { from: LinkEnd | null; color: string; x: number; y: number; loose?: boolean }) => void;
  /** the free end goes to a point; `snap` = what it would link to there ('note' = a new note) */
  aim: (x: number, y: number, snap: LinkEnd | 'note' | null) => void;
  /** let go: it landed (the link itself takes over), or it springs back */
  drop: (how: 'land' | 'back') => void;
}
interface P {
  x: number;
  y: number;
  vx: number;
  vy: number;
}
interface Rope {
  from: LinkEnd | null;
  x: number;
  y: number;
  loose: boolean;
  snap: LinkEnd | 'note' | null;
  /** where the end is drawn, and how far it still is from where it belongs */
  tip: [number, number];
  off: [number, number];
  p1: P;
  p2: P;
  back: number;
  last: number;
}
interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
  pane: DOMRect;
  side: 'pdf' | 'ws';
}
interface End {
  x: number;
  y: number;
  nx: number;
  ny: number;
  /** out of sight: which way */
  off: '' | 'up' | 'down' | 'left' | 'right';
}
interface Line {
  id: string;
  d: string;
  color: string;
  a: End;
  b: End;
  mid: [number, number];
  thread?: boolean;
  label?: string;
  /** the card at one end is being dragged and this line stays with the faded card at its old place */
  ghost?: boolean;
  /** both ends are in the workspace: the line stays in it */
  ws?: boolean;
}
/** how a line was drawn last, and how far that still is from where it belongs now */
interface Shape {
  /** the line as it is meant, without a glide */
  own: Pt[];
  key: string;
  pts: Pt[];
  gap: Pt[] | null;
  t0: number;
}
const GLIDE = 240;
const SAMPLES = 40;

const PAD = 7;

/** how far a line has changed its shape, besides moving with its ends */
const leap = (a: Pt[], b: Pt[]) => {
  const n = b.length - 1;
  const d = a.map((p, i): Pt => [b[i][0] - p[0], b[i][1] - p[1]]);
  return Math.max(...d.map((v, i) => Math.hypot(v[0] - d[0][0] - ((d[n][0] - d[0][0]) * i) / n, v[1] - d[0][1] - ((d[n][1] - d[0][1]) * i) / n)));
};

export function LinkLayer({
  root,
  links,
  threads,
  docId,
  homeId,
  selected,
  canPick,
  api,
  onSelect,
  onGo,
  onPatch,
  onDelete,
  labelOf,
}: {
  /** the element holding the PDF and the workspace */
  root: RefObject<HTMLElement | null>;
  links: WsLink[];
  /** excerpts whose passage is shown with a thin line */
  threads: Excerpt[];
  /** the PDF on screen, and the one the workspace belongs to */
  docId: string;
  homeId: string;
  selected: string | null;
  canPick: boolean;
  api: RefObject<LineApi | null>;
  onSelect: (id: string | null) => void;
  onGo: (end: LinkEnd) => void;
  onPatch: (id: string, patch: Partial<WsLink>) => void;
  onDelete: (id: string) => void;
  labelOf: (end: LinkEnd) => string;
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const st = useRef({ links, threads, docId, homeId });
  st.current = { links, threads, docId, homeId };
  /** new links swing: id → when they landed. Time only moves on with the frames (`clock`) */
  const swing = useRef(new Map<string, number>());
  const clock = useRef(0);
  const again = useRef<() => void>(() => undefined);
  const shapes = useRef(new Map<string, Shape>());
  /** ways already worked out, good as long as the cards lie where they lay */
  const ways = useRef({ cards: '', known: new Map<string, (Route & { segs: Seg[] }) | null>() });
  const clip = useRef<SVGRectElement>(null);
  const clipId = `lnk${useId().replace(/\W/g, '')}`;

  const geometry = useCallback(() => {
    const host = root.current;
    if (!host || !host.getClientRects().length) return null;
    const o = host.getBoundingClientRect();
    const pdf = host.querySelector<HTMLElement>('.pdf-scroll');
    const ws = host.querySelector<HTMLElement>('.ws-scroll');
    if (!pdf) return null;
    const pr = pdf.getBoundingClientRect();
    const wr = ws?.getBoundingClientRect();
    const { docId, homeId } = st.current;

    /** the one card being dragged on its own: a copy follows the pointer, the card itself waits at its place */
    const solo = ws?.querySelector<HTMLElement>('[data-solo]') ?? null;
    const boxOf = (e: LinkEnd, moving = false): Box | null => {
      if ('card' in e) {
        if (!ws || !wr) return null;
        const el = moving && solo?.dataset.solo === e.card ? solo : ws.querySelector<HTMLElement>(`[data-x="${e.card}"]`) ?? ws.querySelector<HTMLElement>(`[data-holds~="${e.card}"]`);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { l: r.left, t: r.top, r: r.right, b: r.bottom, pane: wr, side: 'ws' };
      }
      if ((e.doc ?? homeId) !== docId) {
        // a passage of a PDF that isn't on screen: its tab
        const tab = host.querySelector<HTMLElement>(`[data-doctab="${e.doc ?? homeId}"]`);
        if (!tab) return null;
        const r = tab.getBoundingClientRect();
        const x = (r.left + r.right) / 2;
        return { l: x, t: r.bottom, r: x, b: r.bottom, pane: o, side: 'pdf' };
      }
      const s = spotBox(pdf, e.page, e.y);
      if (!s) return null;
      if (s.hidden) {
        const c = s.crease;
        const x = c.left + c.width * Math.max(0.05, Math.min(0.95, e.x));
        return { l: x, t: c.top + c.height / 2, r: x, b: c.top + c.height / 2, pane: pr, side: 'pdf' };
      }
      const g = s.page;
      const R = e.rects?.length ? e.rects : null;
      const x0 = R ? Math.min(...R.map((r) => r[0])) : e.x, x1 = R ? Math.max(...R.map((r) => r[0] + r[2])) : e.x;
      const y0 = R ? Math.min(...R.map((r) => r[1])) : e.y, y1 = R ? Math.max(...R.map((r) => r[1] + r[3])) : e.y;
      return { l: g.left + x0 * g.width, t: g.top + y0 * g.height, r: g.left + x1 * g.width, b: g.top + y1 * g.height, pane: pr, side: 'pdf' };
    };
    /** where the line meets the box on its way to (tx, ty), kept inside the pane */
    const attach = (b: Box, tx: number, ty: number, sameSide: boolean): End => {
      const cx = (b.l + b.r) / 2, cy = (b.t + b.b) / 2;
      let x: number, y: number, nx = 0, ny = 0;
      if (b.side === 'pdf' && sameSide) (x = b.r), (y = b.b), (nx = 1);
      else if (b.r - b.l < 2 || tx > b.r + 12 || tx < b.l - 12) (nx = tx >= cx ? 1 : -1), (x = nx > 0 ? b.r : b.l), (y = Math.max(b.t + Math.min(14, (b.b - b.t) / 2), Math.min(b.b - Math.min(14, (b.b - b.t) / 2), ty)));
      else (ny = ty >= cy ? 1 : -1), (y = ny > 0 ? b.b : b.t), (x = Math.max(b.l + 14, Math.min(b.r - 14, tx)));
      // beside a line of text the line leaves in the gap below it, so it doesn't strike the words through
      if (b.side === 'pdf' && nx && b.b - b.t < 60) y = b.b + 1;
      const p = b.pane;
      const off: End['off'] = y < p.top + PAD ? 'up' : y > p.bottom - PAD ? 'down' : x < p.left + PAD ? 'left' : x > p.right - PAD ? 'right' : '';
      x = Math.max(p.left + PAD, Math.min(p.right - PAD, x));
      y = Math.max(p.top + PAD, Math.min(p.bottom - PAD, y));
      return { x: x - o.left, y: y - o.top, nx, ny, off };
    };
    const curve = (a: End, b: End, t0?: number): { d: string; mid: [number, number]; pts: Pt[] } => {
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const k = Math.max(18, Math.min(140, dist * 0.42));
      const c1 = [a.x + a.nx * k, a.y + a.ny * k], c2 = [b.x + b.nx * k, b.y + b.ny * k];
      if (t0 !== undefined) {
        const t = Math.max(0, clock.current - t0);
        const w = (Math.min(30, 8 + dist * 0.07) * Math.exp(-t / 150) * Math.cos(t / 42)) / (dist || 1);
        const nx = (a.y - b.y) * w, ny = (b.x - a.x) * w;
        (c1[0] += nx), (c1[1] += ny), (c2[0] += nx), (c2[1] += ny);
      }
      const f = (n: number) => n.toFixed(1);
      return {
        d: `M${f(a.x)} ${f(a.y)}C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(b.x)} ${f(b.y)}`,
        pts: onCurve([a.x, a.y], [c1[0], c1[1]], [c2[0], c2[1]], [b.x, b.y], SAMPLES),
        mid: [(a.x + 3 * c1[0] + 3 * c2[0] + b.x) / 8, (a.y + 3 * c1[1] + 3 * c2[1] + b.y) / 8],
      };
    };
    /** what a link shouldn't cross: cards, folded groups, and open groups that hold neither end. In the workspace's own measure */
    const canvas = ws?.querySelector<HTMLElement>('.ws-canvas');
    const cards = () => {
      if (!ws || !canvas) return null;
      const c = canvas.getBoundingClientRect();
      const zoom = c.width / (canvas.offsetWidth || 1) || 1;
      const boxes = [...canvas.querySelectorAll<HTMLElement>('[data-x], [data-g]')].map((el): RBox => {
        const r = el.getBoundingClientRect();
        return { id: el.dataset.x ?? el.dataset.g!, l: (r.left - c.left) / zoom, t: (r.top - c.top) / zoom, r: (r.right - c.left) / zoom, b: (r.bottom - c.top) / zoom };
      });
      return { boxes, zoom, x: c.left - o.left, y: c.top - o.top };
    };
    return { o, wr, boxOf, attach, curve, cards, solo: solo?.dataset.solo };
  }, [root]);

  const compute = useCallback(() => {
    const geo = geometry();
    if (!geo) return;
    const { o, wr, boxOf, attach, curve, cards, solo } = geo;
    const { links, threads, docId, homeId } = st.current;
    const out: Line[] = [];
    const inWs = cards();
    if (inWs) {
      const now = inWs.boxes.map((b) => `${b.id}${Math.round(b.l)},${Math.round(b.t)},${Math.round(b.r)},${Math.round(b.b)}`).join(';');
      if (ways.current.cards !== now || ways.current.known.size > 400) ways.current = { cards: now, known: new Map() };
    }
    if (clip.current && wr) for (const [k, v] of Object.entries({ x: wr.left - o.left, y: wr.top - o.top, width: wr.width, height: wr.height })) clip.current.setAttribute(k, String(Math.round(v)));
    /** the way around the cards between two ends, null when the direct line is free or there is none */
    const around = (id: string, A: Box, B: Box, a: End, b: End, direct: Pt[]): { a: End; b: End; segs: Seg[]; key: string } | null => {
      if (!inWs || (A.side === 'pdf' && B.side === 'pdf')) return null;
      const { zoom: z, x: ox, y: oy } = inWs;
      const own = ([x, y]: Pt): Pt => [(x - ox) / z, (y - oy) / z];
      const box = (q: Box): RBox => ({ id: '', l: (q.l - o.left - ox) / z, t: (q.t - o.top - oy) / z, r: (q.r - o.left - ox) / z, b: (q.b - o.top - oy) / z });
      const pa = own([a.x, a.y]), pb = own([b.x, b.y]);
      const holds = (q: RBox, [x, y]: Pt) => x > q.l - 3 && x < q.r + 3 && y > q.t - 3 && y < q.b + 3;
      const others = inWs.boxes.filter((q) => !holds(q, pa) && !holds(q, pb));
      const was = shapes.current.get(id)?.key ?? '';
      // once around, it only goes straight again when there is a little room
      if (!over(direct.map(own), others, was ? 7 : 1)) return null;
      const ends = (q: Box, e: End, p: Pt, to: Pt): { ports: Port[]; self: RBox[] } => {
        if (q.side === 'pdf' || e.off) return { ports: [{ x: p[0], y: p[1], nx: e.nx, ny: e.ny }], self: [] };
        const r = box(q);
        return { ports: ports(r, to), self: [r] };
      };
      const ea = ends(A, a, pa, pb), eb = ends(B, b, pb, pa);
      const k = [id, ...pa, ...pb].map((n) => (typeof n === 'number' ? Math.round(n) : n)).join();
      let w = ways.current.known.get(k);
      if (w === undefined) {
        const self = [...ea.self, ...eb.self];
        const r = route(ea.ports, eb.ports, [...others, ...self], was);
        ways.current.known.set(k, (w = r && { ...r, segs: flow(r, others, self) }));
      }
      if (!w) return null;
      const back = (x: number, y: number): Pt => [x * z + ox, y * z + oy];
      const end = (q: Port, e: End): End => {
        const [x, y] = back(q.x, q.y);
        return { x, y, nx: q.nx, ny: q.ny, off: e.off };
      };
      const ra = end(w.a, a), rb = end(w.b, b);
      return { a: ra, b: rb, segs: w.segs.map((s) => s.map(([x, y]) => back(x, y)) as Seg), key: w.key };
    };
    const drawn = new Set<string>();
    let gliding = false;
    const line = (id: string, A: Box | null, B: Box | null, color: string, extra: Partial<Line> = {}) => {
      if (!A || !B) return;
      const same = A.side === B.side;
      const a = attach(A, (B.l + B.r) / 2, (B.t + B.b) / 2, same);
      const b = attach(B, (A.l + A.r) / 2, (A.t + A.b) / 2, same);
      // both ends out of sight: nothing to see
      if (a.off && b.off && (same || extra.thread)) return;
      const c = curve(a, b, swing.current.get(id));
      const w = around(id, A, B, a, b, c.pts);
      const ws = same && A.side === 'ws';
      const key = w?.key ?? '';
      let pts = w ? spread(along([w.a.x, w.a.y], w.segs), SAMPLES) : c.pts;
      const old = shapes.current.get(id);
      const shape: Shape = { key, pts, own: pts, gap: old?.gap ?? null, t0: old?.t0 ?? 0 };
      // another way than a moment ago: it glides over instead of jumping
      if (old && (old.key !== key || (w && leap(old.own, pts) > 8)) && !calm()) (shape.gap = old.pts.map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]])), (shape.t0 = clock.current);
      const u = shape.gap ? (clock.current - shape.t0) / GLIDE : 1;
      if (u >= 1) shape.gap = null;
      // a new link that goes around cards swings as well
      const t0 = swing.current.get(id);
      const wave = w && t0 !== undefined ? 9 * Math.exp(-(clock.current - t0) / 150) * Math.cos((clock.current - t0) / 42) : 0;
      if (shape.gap || wave) {
        const left = shape.gap ? 1 - u * u * (3 - 2 * u) : 0;
        pts = pts.map((p, i) => [p[0] + (shape.gap?.[i][0] ?? 0) * left, p[1] + (shape.gap?.[i][1] ?? 0) * left + wave * Math.sin((Math.PI * i) / SAMPLES)]);
      }
      if (shape.gap) gliding = true;
      shape.pts = pts;
      shapes.current.set(id, shape);
      drawn.add(id);
      const ends = w ?? { a, b };
      if (!shape.gap && !wave) out.push({ id, color, a: ends.a, b: ends.b, ws, ...(w ? { d: flowPath([w.a.x, w.a.y], w.segs), mid: pts[SAMPLES / 2] } : { d: c.d, mid: c.mid }), ...extra });
      else out.push({ id, color, a: { ...ends.a, x: pts[0][0], y: pts[0][1] }, b: { ...ends.b, x: pts[SAMPLES][0], y: pts[SAMPLES][1] }, ws, d: polyline(pts), mid: pts[SAMPLES / 2], ...extra });
    };
    /** while its card is dragged a line is there twice: to the old place, and to the card in the hand */
    const both = (id: string, a: LinkEnd, b: LinkEnd, color: string, extra: Partial<Line>) => {
      const held = !!solo && (('card' in a && a.card === solo) || ('card' in b && b.card === solo));
      // the card has landed: its line is the one that was in the hand
      const hand = !held && shapes.current.get(`${id}~held`);
      if (hand) shapes.current.set(id, hand);
      line(id, boxOf(a), boxOf(b), color, held ? { ...extra, ghost: true } : extra);
      if (held) line(`${id}~held`, boxOf(a, true), boxOf(b, true), color, extra);
    };
    for (const e of threads) if (e.page && e.rects?.[0]) both(`t-${e.id}`, { card: e.id }, { doc: e.doc, page: e.page, x: e.rects[0][0], y: e.rects[0][1] + e.rects[0][3] / 2, rects: e.rects }, e.color, { thread: true });
    const away = (e: LinkEnd) => !('card' in e) && (e.doc ?? homeId) !== docId;
    for (const l of links) if (!(away(l.a) && away(l.b))) both(l.id, l.a, l.b, l.color, { label: l.label });
    setLines((old) => (JSON.stringify(old) === JSON.stringify(out) ? old : out));
    for (const [id, t0] of swing.current) if (clock.current - t0 > 900) swing.current.delete(id);
    for (const id of shapes.current.keys()) if (!drawn.has(id)) shapes.current.delete(id);
    if (swing.current.size || gliding) again.current();
  }, [geometry]);

  const raf = useRef(0);
  const update = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      clock.current = performance.now();
      compute();
    });
  }, [compute]);
  again.current = update;

  /* ---------------------------------------------------------------- the string in your hand */
  const rope = useRef<Rope | null>(null);
  const ropeRaf = useRef(0);
  const ropeEl = useRef<SVGGElement>(null);
  const cord = useRef<SVGPathElement>(null);
  const startDot = useRef<SVGCircleElement>(null);
  const tipEl = useRef<SVGGElement>(null);
  const aimEl = useRef<SVGRectElement>(null);
  const hide = () => {
    cancelAnimationFrame(ropeRaf.current);
    ropeRaf.current = 0;
    rope.current = null;
    ropeEl.current?.classList.remove('shown');
  };
  const frame = () => {
    ropeRaf.current = 0;
    const r = rope.current, geo = geometry(), g = ropeEl.current;
    if (!r || !geo || !g) return hide();
    const { o, wr, boxOf, attach } = geo;
    const now = performance.now();
    const dt = Math.min(32, now - r.last) / 1000;
    r.last = now;
    const still = calm();
    const fromBox = r.from && boxOf(r.from);
    const snapBox = r.snap && r.snap !== 'note' ? boxOf(r.snap) : null;
    const sideOf = (x: number): Box['side'] => (wr && x > wr.left ? 'ws' : 'pdf');
    // the end belongs at the cursor, on the edge of what it would link to, or (fingers) hanging beside its start
    let want: [number, number] = [r.x - o.left, r.y - o.top];
    if (r.loose && fromBox) want = [Math.min(o.width - 20, fromBox.r - o.left + 34), Math.min(o.height - 24, fromBox.b - o.top + 62)];
    const c = fromBox && [(fromBox.l + fromBox.r) / 2, (fromBox.t + fromBox.b) / 2];
    if (snapBox && c) {
      const e = attach(snapBox, c[0], c[1], snapBox.side === fromBox.side);
      want = [e.x, e.y];
    }
    const fade = still ? 0 : Math.exp(-dt / 0.05);
    r.off = [r.off[0] * fade, r.off[1] * fade];
    let tip: [number, number] = [want[0] + r.off[0], want[1] + r.off[1]];
    const start = fromBox ? attach(fromBox, tip[0] + o.left, tip[1] + o.top, sideOf(tip[0] + o.left) === fromBox.side) : null;
    if (r.back) {
      const t = still ? 1 : Math.min(1, (now - r.back) / 190);
      const to: [number, number] = start ? [start.x, start.y] : tip;
      if (t >= 1) return hide();
      const e = t * t;
      tip = [tip[0] + (to[0] - tip[0]) * e, tip[1] + (to[1] - tip[1]) * e];
      g.style.opacity = String(start ? 1 : 1 - t);
    }
    r.tip = tip;
    const pull = (p: P, x: number, y: number) => {
      if (still) return void ((p.x = x), (p.y = y));
      // small steps keep the spring calm on slow frames
      for (let i = 0; i < 4; i++) {
        const h = dt / 4;
        p.vx += ((x - p.x) * 240 - p.vx * 15) * h;
        p.vy += ((y - p.y) * 240 - p.vy * 15) * h;
        p.x += p.vx * h;
        p.y += p.vy * h;
      }
    };
    const f = (n: number) => n.toFixed(1);
    if (start) {
      const dist = Math.hypot(tip[0] - start.x, tip[1] - start.y);
      const sag = r.back ? 0 : Math.max(6, 54 - dist * 0.09);
      const k = Math.min(70, dist * 0.3);
      const mid = (n: number) => [start.x + (tip[0] - start.x) * n, start.y + (tip[1] - start.y) * n + sag];
      const [ax, ay] = mid(0.3), [bx, by] = mid(0.72);
      pull(r.p1, ax + start.nx * k, ay + start.ny * k);
      pull(r.p2, bx, by);
      cord.current?.setAttribute('d', `M${f(start.x)} ${f(start.y)}C${f(r.p1.x)} ${f(r.p1.y)} ${f(r.p2.x)} ${f(r.p2.y)} ${f(tip[0])} ${f(tip[1])}`);
      startDot.current?.setAttribute('cx', f(start.x));
      startDot.current?.setAttribute('cy', f(start.y));
    } else {
      // nothing linked yet: a short end swings below the cursor
      pull(r.p1, tip[0] - 5, tip[1] + 16);
      pull(r.p2, tip[0] + 2, tip[1] + 34);
      cord.current?.setAttribute('d', `M${f(tip[0])} ${f(tip[1])}Q${f(r.p1.x)} ${f(r.p1.y)} ${f(r.p2.x)} ${f(r.p2.y)}`);
    }
    startDot.current?.setAttribute('r', start ? '4.5' : '0');
    tipEl.current?.setAttribute('transform', `translate(${f(tip[0])} ${f(tip[1])})`);
    g.classList.toggle('note', r.snap === 'note' && !!r.from && !r.back);
    g.classList.toggle('on', !!snapBox && !r.back);
    if (snapBox && aimEl.current) {
      const m = snapBox.side === 'ws' ? 4 : 3;
      for (const [k, v] of Object.entries({ x: snapBox.l - o.left - m, y: snapBox.t - o.top - m, width: snapBox.r - snapBox.l + 2 * m, height: snapBox.b - snapBox.t + 2 * m, rx: snapBox.side === 'ws' ? 13 : 5 })) aimEl.current.setAttribute(k, f(v));
    }
    g.classList.add('shown');
    ropeRaf.current = requestAnimationFrame(frame);
  };
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const local = (x: number, y: number): [number, number] => {
    const o = root.current?.getBoundingClientRect();
    return [x - (o?.left ?? 0), y - (o?.top ?? 0)];
  };
  /** the end goes somewhere else: it gets there quickly instead of jumping */
  const from = (r: Rope, [x, y]: [number, number]) => (r.off = [r.tip[0] - x, r.tip[1] - y]);
  useImperativeHandle(api, () => ({
    update,
    hold: ({ from: end, color, x, y, loose = false }) => {
      const at = rope.current && !rope.current.back ? rope.current.tip : local(x, y);
      const p = (): P => ({ x: at[0], y: at[1], vx: 0, vy: 0 });
      rope.current = { from: end, x, y, loose, snap: null, tip: at, off: [0, 0], p1: p(), p2: p(), back: 0, last: performance.now() };
      if (loose && end) {
        const b = geometry()?.boxOf(end);
        const o = root.current!.getBoundingClientRect();
        if (b) from(rope.current, [b.r - o.left + 34, b.b - o.top + 62]);
      } else from(rope.current, local(x, y));
      if (ropeEl.current) {
        ropeEl.current.style.opacity = '';
        ropeEl.current.style.setProperty('--lc', color);
      }
      if (!ropeRaf.current) ropeRaf.current = requestAnimationFrame(() => frameRef.current());
    },
    aim: (x, y, snap) => {
      const r = rope.current;
      if (!r || r.back) return;
      const key = (s: Rope['snap']) => (s && s !== 'note' ? JSON.stringify('card' in s ? s.card : [s.page, s.rects]) : '');
      if (key(snap) !== key(r.snap) || r.loose) {
        // onto a target or off it: the way there is covered in a blink
        const g = geometry();
        const b = snap && snap !== 'note' ? g?.boxOf(snap) : null;
        const s = r.from && g?.boxOf(r.from);
        const e = b && s ? g!.attach(b, (s.l + s.r) / 2, (s.t + s.b) / 2, b.side === s.side) : null;
        from(r, e ? [e.x, e.y] : local(x, y));
      }
      Object.assign(r, { x, y, snap, loose: false });
    },
    drop: (how) => {
      const r = rope.current;
      if (!r || r.back) return;
      if (how === 'land') return hide();
      r.back = performance.now();
      r.off = [r.tip[0] - (r.x - (root.current?.getBoundingClientRect().left ?? 0)), r.tip[1] - (r.y - (root.current?.getBoundingClientRect().top ?? 0))];
      r.snap = null;
      r.loose = false;
    },
  }));
  useEffect(() => () => cancelAnimationFrame(ropeRaf.current), []);

  /* links that came or went since the last render */
  const [cuts, setCuts] = useState<{ id: string; d: string; color: string }[]>([]);
  const before = useRef({ links, docId, homeId });
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { links, docId, homeId };
    if (was.links === links || was.docId !== docId || was.homeId !== homeId || calm()) return;
    const old = new Set(was.links.map((l) => l.id)), now = new Set(links.map((l) => l.id));
    clock.current = performance.now();
    const fresh = links.filter((l) => !old.has(l.id));
    // one at a time swings; a whole workspace arriving (sync, undo) just appears
    if (fresh.length < 3) for (const l of fresh) swing.current.set(l.id, clock.current);
    const cut = lines.filter((l) => !l.thread && old.has(l.id) && !now.has(l.id)).map((l) => ({ id: l.id, d: l.d, color: l.color }));
    if (!cut.length) return;
    setCuts(cut);
    window.setTimeout(() => setCuts((c) => (c === cut ? [] : c)), 330);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [links, docId, homeId]);
  // after every render of the view (a card moved, a link added …) and whenever either side scrolls or changes size
  useLayoutEffect(compute);
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    host.addEventListener('scroll', update, true);
    host.addEventListener('touchmove', update, { passive: true });
    host.addEventListener('transitionend', update);
    window.addEventListener('resize', update);
    const ro = new ResizeObserver(update);
    ro.observe(host);
    host.querySelectorAll('.pdf-scroll, .pdf-pages, .ws-scroll').forEach((e) => ro.observe(e));
    return () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      host.removeEventListener('scroll', update, true);
      host.removeEventListener('touchmove', update);
      host.removeEventListener('transitionend', update);
      window.removeEventListener('resize', update);
      ro.disconnect();
    };
  }, [root, update]);

  const sel = lines.find((l) => l.id === selected);
  const selLink = links.find((l) => l.id === selected);
  const W = root.current?.clientWidth ?? 800;
  const arrow = (e: End) => (e.off === 'up' ? 'M-5 3L0 -3L5 3' : e.off === 'down' ? 'M-5 -3L0 3L5 -3' : e.off === 'left' ? 'M3 -5L-3 0L3 5' : 'M-3 -5L3 0L-3 5');
  return (
    <div className={`lnk-layer ${canPick ? 'pick' : ''}`}>
      <svg aria-hidden>
        <clipPath id={clipId}>
          <rect ref={clip} />
        </clipPath>
        {lines.map((l) => (
          <g key={l.id} className={`lnk ${l.thread ? 'thread' : ''} ${l.ghost ? 'ghost' : ''} ${selected === l.id ? 'on' : ''}`} style={{ ['--lc' as string]: l.color } as CSSProperties}>
            {!l.thread && <path className="hit" d={l.d} clipPath={l.ws ? `url(#${clipId})` : undefined} data-link={l.id} onClick={() => onSelect(selected === l.id ? null : l.id)} />}
            <path className="ln" d={l.d} clipPath={l.ws ? `url(#${clipId})` : undefined} />
            {[l.a, l.b].map((e, i) =>
              e.off ? (
                <g key={i} transform={`translate(${e.x} ${e.y})`} className="off" onClick={() => {
                  const k = links.find((x) => x.id === l.id);
                  if (k) onGo(i ? k.b : k.a);
                }}>
                  <circle r={8} />
                  <path d={arrow(e)} />
                </g>
              ) : (
                <circle key={i} className="end" cx={e.x} cy={e.y} r={l.thread ? 2.5 : 4} />
              ),
            )}
          </g>
        ))}
        {cuts.map((c) => (
          <path key={c.id} className="lnk-cut" d={c.d} pathLength={1} style={{ ['--lc' as string]: c.color } as CSSProperties} />
        ))}
        <g ref={ropeEl} className="rope">
          <rect ref={aimEl} className="aim" />
          <path ref={cord} className="cord" />
          <circle ref={startDot} className="end" />
          <g ref={tipEl} className="tip">
            <circle className="halo" r={11} />
            <circle className="end" r={5} />
            <path className="plus" d="M16 -14v8M12 -10h8" />
          </g>
        </g>
      </svg>
      {lines.map((l) => l.label && l.id !== selected && (
        <button key={l.id} className={`lnk-label ${l.ghost ? 'ghost' : ''}`} style={{ left: l.mid[0], top: l.mid[1], ['--lc' as string]: l.color } as CSSProperties} onClick={() => onSelect(l.id)}>
          {l.label}
        </button>
      ))}
      {sel && selLink && (
        <div className="lnk-bar" role="dialog" aria-label="Link" style={{ left: Math.max(130, Math.min(W - 130, sel.mid[0])), top: Math.max(44, sel.mid[1]) }}>
          <div className="lnk-go">
            <button onClick={() => onGo(selLink.a)} title="Go to this end">
              <Icon name="link" size={13} /> <span>{labelOf(selLink.a)}</span>
            </button>
            <button onClick={() => onGo(selLink.b)} title="Go to this end">
              <Icon name="link" size={13} /> <span>{labelOf(selLink.b)}</span>
            </button>
          </div>
          <div className="lnk-row">
            <input
              key={selLink.id}
              defaultValue={selLink.label ?? ''}
              placeholder="Name this link"
              aria-label="Name of the link"
              onBlur={(e) => e.target.value.trim() !== (selLink.label ?? '') && onPatch(selLink.id, { label: e.target.value.trim() || undefined })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur(), onSelect(null);
              }}
            />
            {LINK_COLORS.map((c) => (
              <button key={c} className={`dot ${selLink.color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => onPatch(selLink.id, { color: c })} />
            ))}
            <button className="ic" aria-label="Remove the link" title="Remove the link" onClick={() => onDelete(selLink.id)}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
