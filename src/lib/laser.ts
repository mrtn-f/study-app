/*
 * The laser pointer, on canvases of its own over the part of the page in view. A line is four canvases on top of each other
 * (two for the glow, the colour, the bright core), each painted opaque and see-through as a whole: so "stay" only ever
 * paints the piece that is new, however long it is used, and the pieces never show where they overlap.
 *   dot: only the tip, gone 0.25 s after the lift · trail: the last 0.45 s, a finished one fades in 0.6 s ·
 *   stay: everything stays while you point, then fades after LASER_HOLD (touching down again brings it all back)
 */
export type LaserMode = 'dot' | 'trail' | 'stay';
/** the "stay" laser: how long it stays after the pen lifts, then how long it takes to fade (ms) */
export const LASER_HOLD = 1000,
  LASER_FADE = 1000;

const VIEWS = '.nb-scroll, .pdf-scroll, .ws-scroll';
/** width (page units), see-through, pixels per device pixel (a glow is soft anyway) */
const LAYERS = [
  { w: 24, alpha: 0.13, res: 0.25 },
  { w: 14, alpha: 0.24, res: 0.5 },
  { w: 6.5, alpha: 0.85, res: 1 },
  { w: 2, alpha: 0.95, res: 1 },
];
const TRAIL = 450;

interface Trail {
  /** page units x, y and the time */
  pts: [number, number, number][];
  end?: number;
  /** "stay": how many points are on the canvas */
  done: number;
}

let shared: { cs: HTMLCanvasElement[]; owner: Laser | null } | null = null;

export class Laser {
  private trails: Trail[] = [];
  private raf = 0;
  private lift: number | null = null;
  private mode: LaserMode = 'trail';
  private color = '#ff3b30';
  private ratio = 1;
  private place = '';
  private t: [number, number, number, number] = [1, 1, 0, 0];
  private cs: HTMLCanvasElement[] = [];
  /** the bright spot at the pen, moved around as a whole */
  private tip = document.createElement('i');
  /** `layer` = an empty element that covers the page */
  constructor(private layer: HTMLElement) {}

  down(host: HTMLElement, ratio: number, mode: LaserMode, color: string, x: number, y: number) {
    if (mode !== this.mode || color !== this.color || mode === 'dot') this.trails = [];
    Object.assign(this, { mode, color, ratio, lift: null });
    this.settle(host);
    this.trails.push({ pts: [[x * 1000, y * 1000 * ratio, performance.now()]], done: 0 });
    this.raf ||= requestAnimationFrame(this.frame);
  }
  move(x: number, y: number) {
    const t = this.trails[this.trails.length - 1];
    if (!t || t.end) return;
    const p: [number, number, number] = [x * 1000, y * 1000 * this.ratio, performance.now()];
    const l = t.pts[t.pts.length - 1];
    if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 0.6) return void (l[2] = p[2]);
    t.pts.push(p);
  }
  up() {
    const t = this.trails[this.trails.length - 1];
    if (t) t.end = this.lift = performance.now();
  }
  end() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.trails = [];
    // layers with nothing on them still cost
    this.tip.remove();
    if (shared?.owner === this) (shared.owner = null), shared.cs.forEach((c) => c.remove());
  }

  /** put the canvases over the part of the page in view; what stays is painted again when that is another part */
  private settle(host: HTMLElement) {
    shared ??= { cs: LAYERS.map(() => document.createElement('canvas')), owner: null };
    if (shared.owner !== this) shared.owner?.end();
    shared.owner = this;
    this.cs = shared.cs;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = host.getBoundingClientRect();
    const v = host.closest(VIEWS)?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight);
    const x = Math.floor(Math.max(0, v.left, r.left)), y = Math.floor(Math.max(0, v.top, r.top));
    const w = Math.max(1, Math.ceil(Math.min(innerWidth, v.right, r.right) - x)), h = Math.max(1, Math.ceil(Math.min(innerHeight, v.bottom, r.bottom) - y));
    // the page may be scaled as a whole (the PDF workspace)
    const k = r.width / (host.offsetWidth || r.width);
    this.t = [(r.width / 1000) * dpr, (r.height / (1000 * this.ratio)) * dpr, (r.left - x) * dpr, (r.top - y) * dpr];
    const place = `${this.t} ${w} ${h}`;
    const same = place === this.place && this.cs[0].parentElement === this.layer;
    this.place = place;
    if (same) return;
    this.cs.forEach((c, i) => {
      const q = dpr * LAYERS[i].res;
      c.width = Math.ceil(w * q);
      c.height = Math.ceil(h * q);
      c.style.cssText = `position:absolute;left:${(x - r.left) / k}px;top:${(y - r.top) / k}px;width:${c.width / q / k}px;height:${c.height / q / k}px;opacity:${LAYERS[i].alpha}`;
    });
    this.layer.append(...this.cs);
    for (const t of this.trails) t.done = 0;
  }
  private wipe() {
    for (const c of this.cs) {
      const g = c.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, c.width, c.height);
    }
  }
  /** one line on every canvas, from its point `from` on */
  private line(t: Trail, from: number, alpha: number) {
    const p = t.pts;
    this.cs.forEach((c, i) => {
      const g = c.getContext('2d')!;
      const { w, res } = LAYERS[i];
      g.setTransform(this.t[0] * res, 0, 0, this.t[1] * res, this.t[2] * res, this.t[3] * res);
      g.lineCap = g.lineJoin = 'round';
      g.lineWidth = this.mode === 'dot' ? w * (i < 2 ? 1.4 : 2.2) : w;
      g.strokeStyle = i === 3 ? '#fff' : this.color;
      g.globalAlpha = alpha;
      const a = Math.max(0, from - 2);
      g.beginPath();
      // through the middles between the points: round corners also when the pen is fast
      g.moveTo(...(a ? ([(p[a][0] + p[a + 1][0]) / 2, (p[a][1] + p[a + 1][1]) / 2] as const) : ([p[0][0], p[0][1]] as const)));
      for (let k = a + 1; k < p.length - 1; k++) g.quadraticCurveTo(p[k][0], p[k][1], (p[k][0] + p[k + 1][0]) / 2, (p[k][1] + p[k + 1][1]) / 2);
      const l = p[p.length - 1];
      g.lineTo(l[0] + 0.01, l[1]);
      g.stroke();
      g.globalAlpha = 1;
    });
  }
  private frame = () => {
    this.raf = 0;
    const now = performance.now();
    if (this.mode === 'stay') {
      const age = this.lift === null ? 0 : now - this.lift - LASER_HOLD;
      this.layer.style.opacity = age <= 0 ? '' : String(Math.max(0, 1 - age / LASER_FADE));
      if (age > LASER_FADE) this.trails = [];
      if (this.trails.length && this.trails.every((t) => !t.done)) this.wipe();
      for (const t of this.trails) if (t.done < t.pts.length) this.line(t, t.done, 1), (t.done = t.pts.length);
    } else {
      this.layer.style.opacity = '';
      const gone = this.mode === 'dot' ? 250 : 600;
      this.trails = this.trails.filter((t) => !t.end || now - t.end < gone);
      this.wipe();
      for (const t of this.trails) {
        if (this.mode === 'dot') t.pts = t.pts.slice(-1);
        else if (!t.end) while (t.pts.length > 2 && now - t.pts[0][2] > TRAIL) t.pts.shift();
        this.line(t, 0, t.end ? 1 - (now - t.end) / gone : 1);
      }
    }
    const cur = this.trails[this.trails.length - 1];
    if (cur && !cur.end && this.mode !== 'dot') {
      const [x, y] = cur.pts[cur.pts.length - 1];
      const w = this.layer.offsetWidth;
      if (!this.tip.parentElement) this.layer.append(this.tip);
      this.tip.style.cssText = `position:absolute;left:0;top:0;width:1%;aspect-ratio:1;border-radius:50%;background:${this.color};transform:translate3d(${(x / 1000) * w}px,${(y / 1000) * w}px,0) translate(-50%,-50%)`;
    } else this.tip.remove();
    if (this.trails.length) this.raf = requestAnimationFrame(this.frame);
    else this.end(), (this.layer.style.opacity = ''), (this.lift = null);
  };
}
