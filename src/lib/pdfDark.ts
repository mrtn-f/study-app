/*
 * "Dark pages" of a PDF (Item.darkPages): the rendered canvas is inverted by CSS (styles/pdf.css), and the pictures on a
 * page keep their real colours — imageBoxes finds where they are in pdf.js's operator list, PdfPage lays untouched
 * copies of those places over the inverted page. An image that covers (nearly) the whole page is a scan: it is paper.
 */
import type { Dataset, InkStroke } from '../types';

/** a picture on the page, in fractions of the page (0..1, y down) */
export interface PicBox {
  /** its four corners (a turned picture isn't a rectangle) */
  quad: [number, number][];
  /** the part that shows: corners, clips and the page taken together — [x, y, w, h] */
  box: [number, number, number, number];
}

type Matrix = number[];
type Rect = [number, number, number, number]; // x0 y0 x1 y1

/** first `n`, then `m` (as canvas and pdf.js nest transforms) */
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const corners = (m: Matrix, [x0, y0, x1, y1]: Rect) => [apply(m, x0, y0), apply(m, x1, y0), apply(m, x1, y1), apply(m, x0, y1)];
const around = (p: [number, number][]): Rect => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
const cut = (a: Rect, b: Rect): Rect => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

/** share of the page from which an image is the paper itself (a scan) */
export const SCAN = 0.85;
/** smaller images (bullets, icons) are darkened with the text */
export const TINY = 0.01;

/**
 * Where the images of a page are. `ops` = pdf.js's OPS, `view` = the page's viewport transform at scale 1 and `w`,`h`
 * its size (so crop box and page rotation are already in). Image masks are not listed: they are drawn in the text colour.
 */
export function imageBoxes(list: { fnArray: ArrayLike<number>; argsArray: ArrayLike<any> }, ops: Record<string, number>, view: Matrix, w: number, h: number): PicBox[] {
  const page: Matrix = mul([1 / w, 0, 0, 1 / h, 0, 0], view);
  const found: PicBox[] = [];
  let m = page;
  let clip: Rect = [0, 0, 1, 1];
  let clipping = false;
  const stack: [Matrix, Rect][] = [];
  const push = () => stack.push([m, clip]);
  const pop = () => {
    const s = stack.pop();
    if (s) [m, clip] = s;
  };
  const image = (at: Matrix) => {
    const quad = corners(at, [0, 0, 1, 1]);
    const [x0, y0, x1, y1] = cut(around(quad), clip);
    if (x1 > x0 && y1 > y0) found.push({ quad, box: [x0, y0, x1 - x0, y1 - y0] });
  };
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const a = list.argsArray[i];
    if (fn === ops.save || fn === ops.beginGroup) push();
    else if (fn === ops.restore || fn === ops.endGroup || fn === ops.paintFormXObjectEnd || fn === ops.endAnnotation) pop();
    else if (fn === ops.transform) m = mul(m, a);
    else if (fn === ops.clip || fn === ops.eoClip) clipping = true;
    else if (fn === ops.constructPath && clipping) {
      clipping = false;
      if (a[2]) clip = cut(clip, around(corners(m, a[2])));
    } else if (fn === ops.paintFormXObjectBegin) {
      push();
      if (a?.[0]) m = mul(m, a[0]);
      if (a?.[1]) clip = cut(clip, around(corners(m, a[1])));
    } else if (fn === ops.beginAnnotation) {
      // an annotation's look (a stamp) starts again from the page, inside its rectangle
      push();
      const [, rect, transform, matrix] = a;
      clip = rect ? around(corners(page, rect)) : [0, 0, 1, 1];
      m = mul(mul(page, transform ?? [1, 0, 0, 1, 0, 0]), matrix ?? [1, 0, 0, 1, 0, 0]);
    } else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject) image(m);
    else if (fn === ops.paintInlineImageXObjectGroup) for (const e of a[1]) image(mul(m, e.transform));
    else if (fn === ops.paintImageXObjectRepeat) {
      const [, sx, sy, at] = a;
      for (let k = 0; k < at.length; k += 2) image(mul(m, [sx, 0, 0, sy, at[k], at[k + 1]]));
    }
  }
  const area = (p: PicBox) => p.box[2] * p.box[3];
  const pics = found.filter((p) => area(p) >= TINY && area(p) <= SCAN);
  // a scan cut into strips across the page is still the paper
  const strips = pics.filter((p) => p.box[2] > 0.95);
  if (strips.length > 2 && strips.reduce((s, p) => s + area(p), 0) > SCAN) return pics.filter((p) => !strips.includes(p));
  return pics;
}

/** switching it is not reading or changing the document: no `updatedAt`, `lastOpenedAt` or review */
export function toggleDarkPages(update: (fn: (d: Dataset) => Dataset) => void, id: string) {
  update((d) => ({
    ...d,
    items: d.items.map((i) => {
      if (i.id !== id) return i;
      const { darkPages, ...rest } = i;
      return darkPages ? rest : { ...rest, darkPages: true };
    }),
  }));
}

/** the dark paper (white through the filter in pdf.css) */
const PAPER = [28, 28, 28];
const lum = (c: number[]) => {
  const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** how an ink colour is shown on dark paper: one too dark to see there gets the opposite lightness, same hue */
export function inkOnDark(color: InkStroke['color']): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return color;
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  if ((lum(rgb) + 0.05) / (lum(PAPER) + 0.05) >= 3) return color;
  const max = Math.max(...rgb) / 255, min = Math.min(...rgb) / 255;
  const l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  const hue = (() => {
    if (max === min) return 0;
    const [r, g, b] = rgb.map((v) => v / 255);
    const d = max - min;
    return 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  })();
  return `hsl(${Math.round(hue)} ${Math.round(s * 100)}% ${Math.round(Math.min(0.88, Math.max(0.68, 1 - l)) * 100)}%)`;
}
