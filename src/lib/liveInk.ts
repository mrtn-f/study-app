/*
 * The stroke under the pen, drawn on a canvas of its own over the page: once per frame, past React and without repainting
 * the strokes that are already there (they are one SVG, components/InkSurface.tsx). One canvas for the whole app, as big
 * as the part of the page in view; it moves to the page that is written on. When the pen lifts, the finished stroke joins
 * the SVG and the canvas is cleared in the same frame.
 *
 * Finished pen strokes first stay on a second canvas below it ("wet", `keep`): adding a line to the SVG makes the browser
 * paint that part of the page again, which on a full page takes longer than the pause between two letters. They join the
 * page together, in a pause (`land` in InkSurface.tsx).
 */
import type { InkStroke } from '../types';
import { paintLive } from './inkRender';

const VIEWS = '.nb-scroll, .pdf-scroll, .ws-scroll';
let canvas: HTMLCanvasElement | null = null;
let grain: HTMLCanvasElement | null = null;
let wetCanvas: HTMLCanvasElement | null = null;
/** whose strokes are on the wet canvas */
let wetOwner: LiveInk | null = null;

/** paper grain for the pencil, as coarse as the SVG filter's (#ink-grain) */
function noise() {
  if (grain) return grain;
  grain = document.createElement('canvas');
  grain.width = grain.height = 256;
  const g = grain.getContext('2d')!;
  const img = g.createImageData(256, 256);
  let s = 3;
  for (let i = 3; i < img.data.length; i += 4) {
    // the filter: alpha = 1.45 - 1.6 x noise, the noise close around 0.5
    let n = 0;
    for (let k = 0; k < 3; k++) n += (s = (s * 16807) % 2147483647) / 2147483647 / 3;
    img.data[i] = 255 * Math.max(0, Math.min(1, 1.45 - 1.6 * (0.25 + n * 0.5)));
  }
  g.putImageData(img, 0, 0);
  return grain;
}

const grains = new Map<string, HTMLCanvasElement>();
/** a colour with the pencil's grain in it, the same size at every zoom (a canvas pattern; `c` is already in page units) */
export function grainPaint(c: CanvasRenderingContext2D, color: string): CanvasPattern {
  let t = grains.get(color);
  if (!t) {
    t = document.createElement('canvas');
    t.width = t.height = 256;
    const g = t.getContext('2d')!;
    g.drawImage(noise(), 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, 256, 256);
    if (grains.size > 24) grains.clear();
    grains.set(color, t);
  }
  const p = c.createPattern(t, 'repeat')!;
  const m = c.getTransform();
  // whole pixels, starting at the page's corner: it goes on from tile to tile
  p.setTransform(new DOMMatrix([1 / m.a, 0, 0, 1 / m.d, 0, 0]));
  return p;
}

const lum = (css: string) => {
  const m = css.match(/[\d.]+/g)?.map(Number);
  return !m || m[3] === 0 ? 1 : (0.3 * m[0] + 0.59 * m[1] + 0.11 * m[2]) / 255;
};

/** the canvas while a page is written on; `layer` = an empty element that covers the page */
export class LiveInk {
  private ctx: CanvasRenderingContext2D | null = null;
  private raf = 0;
  private next: InkStroke | null = null;
  private place: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  private light = true;
  private wet: { s: InkStroke; ratio: number; shade?: (color: string) => string }[] = [];
  /** `onTaken`: another page needs the canvas, the strokes still on it have to join the page; `wets` = finished strokes wait
   *  here (`keep`), pages with tiles don't need that */
  constructor(private layer: HTMLElement, private onTaken: () => void, private wets = true) {}

  /** a stroke starts: put the canvas over the part of the page in view */
  begin(host: HTMLElement, ratio: number, dark: boolean) {
    canvas ??= document.createElement('canvas');
    wetCanvas ??= document.createElement('canvas');
    if (wetOwner && wetOwner !== this) wetOwner.onTaken();
    const was = `${this.place} ${canvas.width} ${canvas.height}`;
    const dpr = window.devicePixelRatio || 1;
    const r = host.getBoundingClientRect();
    const v = host.closest(VIEWS)?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight);
    const snap = (n: number) => Math.floor(n * dpr) / dpr;
    const x = snap(Math.max(0, v.left)), y = snap(Math.max(0, v.top));
    const w = Math.ceil((Math.min(innerWidth, v.right) - x) * dpr), h = Math.ceil((Math.min(innerHeight, v.bottom) - y) * dpr);
    if (w < 1 || h < 1) return;
    // a new size makes a new bitmap, so only when it changed
    const cs = this.wets ? [wetCanvas, canvas] : [canvas];
    if (!this.wets && wetCanvas.isConnected) wetCanvas.remove();
    for (const c of cs) if (c.width !== w || c.height !== h) (c.width = w), (c.height = h);
    // the page may be scaled as a whole (the PDF workspace)
    const k = r.width / (host.offsetWidth || r.width);
    for (const c of cs) Object.assign(c.style, { position: 'absolute', left: `${(x - r.left) / k}px`, top: `${(y - r.top) / k}px`, width: `${w / dpr / k}px`, height: `${h / dpr / k}px` });
    if (cs.some((c) => c.parentElement !== this.layer)) this.layer.append(...cs);
    this.ctx = canvas.getContext('2d');
    this.place = [(r.width / 1000) * dpr, 0, 0, (r.height / (1000 * ratio)) * dpr, (r.left - x) * dpr, (r.top - y) * dpr];
    this.light = !dark && lum(getComputedStyle(host).backgroundColor) > 0.5;
    this.wipe();
    // scrolled since the last stroke: the wet ones are drawn again where they are now
    if (this.wets && (wetOwner !== this || was !== `${this.place} ${w} ${h}`)) {
      wetOwner = this;
      this.wipe(wetCanvas.getContext('2d'));
      for (const x of this.wet) this.paintWet(x);
    }
  }
  private wipe(c = this.ctx) {
    if (!c) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  }
  private paintWet({ s, ratio, shade }: LiveInk['wet'][number]) {
    const c = wetCanvas!.getContext('2d')!;
    c.setTransform(...this.place);
    paintLive(c, s, ratio, shade, false);
  }
  /** a finished stroke stays on the canvas for now, as it will look on the page; false = it can't */
  keep(s: InkStroke, ratio: number, shade?: (color: string) => string) {
    if (!this.ctx || wetOwner !== this) return false;
    const x = { s, ratio, shade };
    this.wet.push(x);
    this.paintWet(x);
    this.clear();
    return true;
  }
  /** the wet strokes are part of the page now */
  dry() {
    this.wet = [];
    if (wetOwner === this && wetCanvas) this.wipe(wetCanvas.getContext('2d'));
  }
  /** shows the stroke in the next frame; several calls within one draw once */
  draw(s: InkStroke, ratio: number, shade?: (color: string) => string) {
    this.next = s;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const c = this.ctx;
      const cur = this.next;
      if (!c || !cur) return;
      const st = this.layer.style;
      const marker = cur.tool === 'marker';
      const [o, b] = marker ? ['0.38', this.light ? 'multiply' : 'normal'] : ['', ''];
      if (st.opacity !== o) st.opacity = o;
      if (st.mixBlendMode !== b) st.mixBlendMode = b;
      this.wipe();
      c.setTransform(...this.place);
      paintLive(c, cur, ratio, shade);
      if (cur.pen === 'pencil' && !cur.shape && !marker) {
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalCompositeOperation = 'destination-in';
        c.fillStyle = c.createPattern(noise(), 'repeat')!;
        c.fillRect(0, 0, c.canvas.width, c.canvas.height);
        c.globalCompositeOperation = 'source-over';
      }
    });
  }
  /** the stroke is part of the page now (or was given up) */
  clear() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.next = null;
    if (this.ctx && canvas?.parentElement === this.layer) this.wipe();
    this.ctx = null;
  }
}
