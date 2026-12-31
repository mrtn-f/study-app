/*
 * The finished strokes of a page as bitmaps, the way drawing apps do it: tiles of canvas over the page, sharp for the zoom,
 * only around the part in view. React and the page's layout never hear of a stroke (components/InkSurface.tsx, `tiles`):
 *   - a new stroke is painted on top of what is there; an erased or changed one repaints only its own box, with the
 *     strokes that touch it. Nothing depends on how full the page is;
 *   - zooming only stretches the bitmaps. Once it rests, new tiles are painted a few per frame and take over together;
 *   - where there is no tile (scrolling fast, zooming out) a small picture of the whole page shows through (`base`).
 * All pages share one painter (`run`): what is in view first, never while the pen writes, a few milliseconds per frame.
 */
import type { InkStroke } from '../types';
import { fillLine, inkPaths, type InkPath } from './inkRender';
import { boundsOf } from './inkGeom';
import { grainPaint } from './liveInk';
import { zooming } from './pinch';
import { writing } from './penGuard';

/** a box in page units (1000 across): x0, y0, x1, y1 */
export type Box = [number, number, number, number];

const boxes = new WeakMap<InkStroke, { ratio: number; box: Box }>();
/** everything a stroke may paint, with its width, caps and corners */
export function inkBox(s: InkStroke, ratio: number): Box {
  const c = boxes.get(s);
  if (c && c.ratio === ratio) return c.box;
  const b = boundsOf(s);
  const w = s.width * 1000;
  const pad = w * (s.tool === 'marker' ? 1 : 1.2) + (s.shape === 'arrow' ? Math.max(14, w * 7) : 0) + 1.5;
  const box: Box = [b[0] * 1000 - pad, b[1] * 1000 * ratio - pad, b[2] * 1000 + pad, b[3] * 1000 * ratio + pad];
  boxes.set(s, { ratio, box });
  return box;
}
const meet = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const around = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** what changed between two lists: strokes that only came on top (`add`), or the boxes to paint again */
export function inkDiff(was: InkStroke[], now: InkStroke[], ratio: number): { add: InkStroke[]; dirty: Box[] } {
  let a = 0;
  while (a < was.length && a < now.length && was[a] === now[a]) a++;
  if (a === was.length) return { add: now.slice(a), dirty: [] };
  let i = was.length, j = now.length;
  while (i > a && j > a && was[i - 1] === now[j - 1]) i--, j--;
  const old = new Set(was.slice(a, i)), fresh = new Set(now.slice(a, j));
  const out: Box[] = [];
  for (const s of old) if (!fresh.has(s)) out.push(inkBox(s, ratio));
  for (const s of fresh) if (!old.has(s)) out.push(inkBox(s, ratio));
  return { add: [], dirty: joinBoxes(out) };
}
/** boxes that touch become one, so nothing is painted twice */
export function joinBoxes(list: Box[]): Box[] {
  const out: Box[] = [];
  for (let b of list) {
    for (let k = 0; k < out.length; ) {
      if (meet(out[k], b)) (b = around(out[k], b)), out.splice(k, 1), (k = 0);
      else k++;
    }
    out.push(b);
  }
  return out;
}

const shapes = new WeakMap<InkPath, Path2D>();
const shapeOf = (p: InkPath) => {
  let path = shapes.get(p);
  if (!path) {
    path = new Path2D(p.line ? undefined : p.d);
    if (p.line) fillLine(path, p.line, (p.width ?? 1) / 2);
    shapes.set(p, path);
  }
  return path;
};

type Shade = ((color: string) => string) | undefined;

function paint(c: CanvasRenderingContext2D, s: InkStroke, ratio: number, shade: Shade) {
  for (const p of inkPaths(s, ratio)) {
    const color = shade && !p.blend ? shade(p.color) : p.color;
    const ink = p.grain ? grainPaint(c, color) : color;
    c.globalAlpha = p.opacity;
    c.globalCompositeOperation = p.blend ?? 'source-over';
    if (p.mode === 'fill' || p.line) (c.fillStyle = ink), c.fill(shapeOf(p));
    else {
      c.strokeStyle = ink;
      c.lineWidth = p.width ?? 1;
      c.lineCap = p.cap ?? 'round';
      c.lineJoin = 'round';
      c.stroke(shapeOf(p));
    }
  }
}

/** device pixels along a tile */
const SIDE = 768;
/** how far around the view tiles are kept ready (css px) */
const AHEAD = 320;
/** the whole page's small picture: pixels across */
const BASE = 1100;
const VIEWS = '.nb-scroll, .pdf-scroll';

interface Tile {
  c: HTMLCanvasElement;
  x: number;
  y: number;
}
const spare: HTMLCanvasElement[] = [];
const canvasOf = (w: number, h: number) => {
  const c = spare.pop() ?? document.createElement('canvas');
  // setting the size also wipes it
  c.width = w;
  c.height = h;
  return c;
};
const giveBack = (c: HTMLCanvasElement) => {
  c.remove();
  if (spare.length < 8) spare.push(c);
  else c.width = c.height = 0;
};

/** the page at one size, cut into tiles */
class Grid {
  el = document.createElement('div');
  tiles = new Map<number, Tile>();
  cols: number;
  rows: number;
  /** device px per css px, and per page unit */
  constructor(public w: number, public h: number, public k: number, ratio: number, public side: number, public ox = 0, public oy = 0) {
    this.cols = Math.max(1, Math.ceil((w * k) / side));
    this.rows = Math.max(1, Math.ceil((h * k) / side));
    this.sx = (w * k) / 1000;
    this.sy = (h * k) / (1000 * ratio);
    this.el.style.cssText = `position:absolute;left:${-ox / k}px;top:${-oy / k}px;width:${w}px;height:${h}px;transform-origin:${ox / k}px ${oy / k}px`;
  }
  sx: number;
  sy: number;
  add(n: number) {
    const x = (n % this.cols) * this.side, y = Math.floor(n / this.cols) * this.side;
    // the last ones only as far as the page goes
    const w = Math.max(1, Math.min(this.side, Math.ceil(this.w * this.k + this.ox) - x)), h = Math.max(1, Math.min(this.side, Math.ceil(this.h * this.k + this.oy) - y));
    const c = canvasOf(w, h);
    c.style.cssText = `position:absolute;left:${x / this.k}px;top:${y / this.k}px;width:${w / this.k}px;height:${h / this.k}px`;
    const t = { c, x, y };
    this.tiles.set(n, t);
    return t;
  }
  drop(n: number) {
    const t = this.tiles.get(n);
    if (t) giveBack(t.c);
    this.tiles.delete(n);
  }
  end() {
    for (const n of [...this.tiles.keys()]) this.drop(n);
    this.el.remove();
  }
  /** paint the strokes that touch `box` again (all of the tile without one); `add` = these on top, nothing is wiped */
  paint(t: Tile, strokes: InkStroke[], ratio: number, shade: Shade, box: Box | null, add = false) {
    const c = t.c.getContext('2d');
    if (!c) return;
    const dx = this.ox - t.x, dy = this.oy - t.y;
    let [x0, y0, x1, y1] = [0, 0, t.c.width, t.c.height];
    if (box) {
      x0 = Math.max(x0, Math.floor(box[0] * this.sx + dx)), y0 = Math.max(y0, Math.floor(box[1] * this.sy + dy));
      x1 = Math.min(x1, Math.ceil(box[2] * this.sx + dx)), y1 = Math.min(y1, Math.ceil(box[3] * this.sy + dy));
      if (x1 <= x0 || y1 <= y0) return;
    }
    const area: Box = [(x0 - dx) / this.sx, (y0 - dy) / this.sy, (x1 - dx) / this.sx, (y1 - dy) / this.sy];
    const here = strokes.filter((s) => meet(inkBox(s, ratio), area));
    const w = x1 - x0, h = y1 - y0;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (!add) c.clearRect(x0, y0, w, h);
    if (!here.length) return;
    const d = draft(w, h);
    d.setTransform(this.sx, 0, 0, this.sy, dx - x0, dy - y0);
    for (const s of here) paint(d, s, ratio, shade);
    c.drawImage(d.canvas, x0, y0);
  }
}

let sheet: CanvasRenderingContext2D | null = null;
/**
 * An empty canvas the strokes are drawn on before they are copied to their tile. It is drawn by the processor
 * (`willReadFrequently`), not by the graphics chip: the iPad's leaves wedges and half discs out of thick lines now and then.
 */
function draft(w: number, h: number): CanvasRenderingContext2D {
  sheet ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  // setting the size also wipes it
  sheet.canvas.width = w;
  sheet.canvas.height = h;
  return sheet;
}

const pages = new Set<InkTiles>();
let raf = 0;
let later = 0;
const kick = () => {
  raf ||= requestAnimationFrame(run);
};
/** the shared painter: a few milliseconds per frame, what is in view first */
function run() {
  raf = 0;
  window.clearTimeout(later);
  // the pen has the whole frame; a finished stroke is already painted (`show`)
  if (writing(260)) return void (later = window.setTimeout(kick, 180));
  const end = performance.now() + (zooming.on ? 4 : 7);
  if (!zooming.on) for (const p of pages) p.look();
  for (const job of zooming.on ? (['base'] as const) : (['view', 'base', 'ahead'] as const))
    for (const p of pages)
      while (p.work(job)) if (performance.now() > end) return kick();
  if (zooming.on) later = window.setTimeout(kick, 120);
}

export class InkTiles {
  private strokes: InkStroke[] = [];
  private shade: Shade;
  private grid: Grid | null = null;
  /** the size before, stretched, until the new one covers the view */
  private old: Grid | null = null;
  private base: Grid | null = null;
  private baseDirty: Box[] | null = null;
  private want: { view: number[]; ahead: number[] } = { view: [], ahead: [] };
  private moved = true;
  private ro: ResizeObserver;
  private scroller: HTMLElement | null;
  /** `root` = an empty element that covers the page */
  constructor(private root: HTMLElement, private ratio: number) {
    pages.add(this);
    this.scroller = root.closest<HTMLElement>(VIEWS);
    this.scroller?.addEventListener('scroll', this.stir, { passive: true });
    window.addEventListener('resize', this.stir);
    this.ro = new ResizeObserver(() => this.size());
    this.ro.observe(root);
  }
  end() {
    pages.delete(this);
    this.ro.disconnect();
    this.scroller?.removeEventListener('scroll', this.stir);
    window.removeEventListener('resize', this.stir);
    this.wipe();
  }
  private wipe() {
    for (const g of [this.grid, this.old, this.base]) g?.end();
    this.grid = this.old = this.base = null;
    this.baseDirty = null;
  }
  private stir = () => {
    this.moved = true;
    kick();
  };

  /** the strokes the page shows from now on; what changed is on the screen in this frame */
  show(strokes: InkStroke[], ratio: number, shade?: (color: string) => string) {
    const was = this.strokes;
    this.strokes = strokes;
    if (ratio !== this.ratio || shade !== this.shade) {
      this.ratio = ratio;
      this.shade = shade;
      this.wipe();
      return this.stir();
    }
    if (!strokes.length) return this.wipe();
    if (was === strokes) return;
    if (!was.length) this.stir();
    const diff = inkDiff(was, strokes, ratio);
    // the highlighter mixes with what is below it, so its part of the page is painted anew
    const mixes = diff.add.some((s) => s.tool === 'marker');
    const add = mixes ? [] : diff.add;
    const dirty = mixes ? joinBoxes(diff.add.map((s) => inkBox(s, ratio))) : diff.dirty;
    const on = joinBoxes(add.map((s) => inkBox(s, ratio)));
    for (const g of [this.grid, this.old])
      for (const t of g?.tiles.values() ?? []) {
        for (const b of on) g!.paint(t, add, ratio, shade, b, true);
        for (const b of dirty) g!.paint(t, strokes, ratio, shade, b);
      }
    if (this.base) (this.baseDirty = joinBoxes([...(this.baseDirty ?? []), ...dirty, ...on])), kick();
    // the shared painter waits while someone writes, a new stroke must not wait with it
    if (was.length || strokes.length < 20) this.cover([...dirty, ...on]);
  }

  /** the cells of a grid under a box that have no tile */
  private bare(g: Grid, box: Box): number[] {
    const cell = (v: number, s: number, o: number, n: number) => Math.max(0, Math.min(n - 1, Math.floor((v * s + o) / g.side)));
    const out: number[] = [];
    for (let y = cell(box[1], g.sy, g.oy, g.rows); y <= cell(box[3], g.sy, g.oy, g.rows); y++)
      for (let x = cell(box[0], g.sx, g.ox, g.cols); x <= cell(box[2], g.sx, g.ox, g.cols); x++) if (!g.tiles.has(y * g.cols + x)) out.push(y * g.cols + x);
    return out;
  }
  /** no tile there yet (just zoomed or scrolled, an empty page until now): these boxes are painted in this frame all the same */
  private cover(list: Box[]) {
    const shown = this.old ?? this.grid;
    const open = shown ? list.filter((b) => this.bare(shown, b).length) : list;
    if (!open.length) return;
    // the small picture shows through there
    if (!this.base && (this.old || zooming.on)) return void this.workBase();
    if (this.base) {
      const now = (this.baseDirty ?? []).filter((b) => open.some((o) => meet(o, b)));
      this.baseDirty = (this.baseDirty ?? []).filter((b) => !now.includes(b));
      for (const b of now) this.base.paint(this.base.tiles.get(0)!, this.strokes, this.ratio, this.shade, b);
      return;
    }
    this.look();
    if (!this.grid) return;
    for (const b of open) for (const n of this.bare(this.grid, b)) this.put(n);
  }

  /** the page has another size (zoom): stretch what is there, in this frame */
  private size() {
    const w = this.root.offsetWidth;
    if (!w) return;
    const g = this.grid;
    if (g && Math.abs(g.w - w) > 0.3) {
      // a size that never got to show is given up, the one on the screen goes on being stretched
      if (this.old) g.end();
      else this.old = g;
      this.grid = null;
    }
    for (const x of [this.old, this.base]) if (x) x.el.style.transform = `scale(${w / x.w}, ${this.root.offsetHeight / x.h})`;
    this.stir();
  }

  /** which tiles are wanted, after scrolling or zooming */
  look() {
    if (!this.moved) return;
    this.moved = false;
    if (!this.strokes.length) return;
    const r = this.root.getBoundingClientRect();
    if (!r.width) return;
    const k = window.devicePixelRatio || 1;
    if (!this.grid) {
      // on whole pixels, or every line would be a little soft
      const off = (v: number) => v * k - Math.floor(v * k + 0.001);
      this.grid = new Grid(this.root.offsetWidth, this.root.offsetHeight, k, this.ratio, SIDE, off(r.left), off(r.top));
      if (this.old) this.grid.el.style.visibility = 'hidden';
      this.root.append(this.grid.el);
    }
    const g = this.grid;
    const v = this.scroller?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight);
    const step = SIDE / k;
    const cells = (more: number) => {
      const out: number[] = [];
      const c0 = Math.max(0, Math.floor((v.left - more - r.left) / step)), c1 = Math.min(g.cols - 1, Math.floor((v.right + more - r.left) / step));
      const r0 = Math.max(0, Math.floor((v.top - more - r.top) / step)), r1 = Math.min(g.rows - 1, Math.floor((v.bottom + more - r.top) / step));
      for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) out.push(y * g.cols + x);
      return out;
    };
    this.want = { view: cells(0), ahead: cells(AHEAD) };
    const keep = new Set(cells(AHEAD * 2));
    let gone = false;
    for (const n of [...g.tiles.keys()]) if (!keep.has(n)) g.drop(n), (gone = true);
    if (gone) this.holes();
  }

  /** one piece of work; false = nothing left */
  work(job: 'view' | 'base' | 'ahead'): boolean {
    if (!this.strokes.length) return false;
    if (job === 'base') return this.workBase();
    const g = this.grid;
    if (!g) return false;
    const n = this.want[job].find((i) => !g.tiles.has(i));
    if (n === undefined) {
      if (job === 'view' && this.old) {
        g.el.style.visibility = '';
        this.old.end();
        this.old = null;
        this.holes();
      }
      return false;
    }
    this.put(n);
    return true;
  }
  private put(n: number) {
    const g = this.grid!;
    const t = g.add(n);
    g.paint(t, this.strokes, this.ratio, this.shade, null);
    g.el.append(t.c);
    if (!this.old) this.holes();
  }

  private full = () => !!this.grid && !this.old && this.grid.tiles.size === this.grid.cols * this.grid.rows;
  private workBase(): boolean {
    if (!this.base) {
      if (this.full()) return false;
      const w = this.root.offsetWidth, h = this.root.offsetHeight;
      if (!w) return false;
      const k = BASE / w;
      const b = (this.base = new Grid(w, h, k, this.ratio, Math.ceil(Math.max(w, h) * k) + 1));
      const t = b.add(0);
      b.paint(t, this.strokes, this.ratio, this.shade, null);
      b.el.append(t.c);
      this.root.prepend(b.el);
      this.holes();
      return true;
    }
    if (!this.baseDirty?.length) return false;
    const box = this.baseDirty.pop()!;
    this.base.paint(this.base.tiles.get(0)!, this.strokes, this.ratio, this.shade, box);
    return true;
  }
  /** the small picture only shows where there is no tile */
  private holes() {
    const b = this.base;
    if (!b) return;
    if (this.full()) return void (b.end(), (this.base = null), (this.baseDirty = null));
    const g = this.old ?? this.grid;
    const c = b.tiles.get(0)!.c;
    const f = (n: number) => n.toFixed(2);
    let d = `M0 0H${f(b.w + 2)}V${f(b.h + 2)}H0Z`;
    if (g)
      for (const t of g.tiles.values()) {
        const q = b.w / (g.w * g.k);
        d += `M${f(t.x * q)} ${f(t.y * q)}h${f(t.c.width * q)}v${f(t.c.height * q)}h${f(-t.c.width * q)}Z`;
      }
    c.style.clipPath = `path(evenodd, "${d}")`;
  }
}
