/*
 * The stroke under the pen, drawn on a canvas of its own over the page: once per frame, past React and without repainting
 * the strokes that are already there (they are one SVG, components/InkSurface.tsx). One canvas for the whole app, as big
 * as the part of the page in view; it moves to the page that is written on. When the pen lifts, the finished stroke joins
 * the SVG and the canvas is cleared in the same frame.
 */
import type { InkStroke } from '../types';
import { paintLive } from './inkRender';

const VIEWS = '.nb-scroll, .pdf-scroll, .ws-scroll';
let canvas: HTMLCanvasElement | null = null;
let grain: HTMLCanvasElement | null = null;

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
  constructor(private layer: HTMLElement) {}

  /** a stroke starts: put the canvas over the part of the page in view */
  begin(host: HTMLElement, ratio: number, dark: boolean) {
    canvas ??= document.createElement('canvas');
    const dpr = window.devicePixelRatio || 1;
    const r = host.getBoundingClientRect();
    const v = host.closest(VIEWS)?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight);
    const snap = (n: number) => Math.floor(n * dpr) / dpr;
    const x = snap(Math.max(0, v.left)), y = snap(Math.max(0, v.top));
    const w = Math.ceil((Math.min(innerWidth, v.right) - x) * dpr), h = Math.ceil((Math.min(innerHeight, v.bottom) - y) * dpr);
    if (w < 1 || h < 1) return;
    // a new size makes a new bitmap, so only when it changed
    if (canvas.width !== w || canvas.height !== h) (canvas.width = w), (canvas.height = h);
    // the page may be scaled as a whole (the PDF workspace)
    const k = r.width / (host.offsetWidth || r.width);
    Object.assign(canvas.style, { position: 'absolute', left: `${(x - r.left) / k}px`, top: `${(y - r.top) / k}px`, width: `${w / dpr / k}px`, height: `${h / dpr / k}px` });
    if (canvas.parentElement !== this.layer) this.layer.appendChild(canvas);
    this.ctx = canvas.getContext('2d');
    this.place = [(r.width / 1000) * dpr, 0, 0, (r.height / (1000 * ratio)) * dpr, (r.left - x) * dpr, (r.top - y) * dpr];
    this.light = !dark && lum(getComputedStyle(host).backgroundColor) > 0.5;
    this.wipe();
  }
  private wipe() {
    if (!this.ctx) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.ctx.canvas.width, this.ctx.canvas.height);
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
