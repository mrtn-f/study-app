/*
 * PDF pages on screen (components/pdf/PdfPage.tsx): finding places in the folded document, the text under a pointer,
 * and cutting an area out of a page as a picture. A page can be on screen as several slices (`.pdf-slice` with
 * data-page / data-y0 / data-y1), with creases (`.pdf-fold` with data-from / data-to) between them.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { InkStroke, PageRect } from '../types';
import { inkPaths } from './inkRender';
import { lineRects } from './pdfWorkspace';
import type { TextRun } from './hideParts';

const num = (el: HTMLElement, k: string) => Number(el.dataset[k]);

export const slicesOf = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>('.pdf-slice'));

/** where a place is on screen (client px): its slice's page box, or the crease it is folded into */
export function spotBox(root: ParentNode, page: number, y: number): { page: DOMRect; hidden: false } | { crease: DOMRect; hidden: true } | null {
  for (const s of root.querySelectorAll<HTMLElement>(`.pdf-slice[data-page="${page}"]`))
    if (y >= num(s, 'y0') - 0.001 && y <= num(s, 'y1') + 0.001) return { page: s.firstElementChild!.getBoundingClientRect(), hidden: false };
  const g = page - 1 + y;
  for (const f of root.querySelectorAll<HTMLElement>('.pdf-fold')) if (g >= num(f, 'from') - 0.001 && g <= num(f, 'to') + 0.001) return { crease: f.getBoundingClientRect(), hidden: true };
  return null;
}
/** client y of a place */
export function spotY(root: ParentNode, page: number, y: number): number | null {
  const b = spotBox(root, page, y);
  return !b ? null : b.hidden ? b.crease.top + b.crease.height / 2 : b.page.top + y * b.page.height;
}

/** the place at a client y as one number (lib/pdfWorkspace.ts "Folding"); in a gap or crease the nearest shown one */
export function placeAt(root: ParentNode, clientY: number): number {
  let best = { d: Infinity, g: 0 };
  for (const s of slicesOf(root)) {
    const r = s.getBoundingClientRect();
    const d = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
    if (d < best.d) {
      const y0 = num(s, 'y0'), y1 = num(s, 'y1');
      best = { d, g: num(s, 'page') - 1 + y0 + (y1 - y0) * Math.max(0, Math.min(1, (clientY - r.top) / (r.height || 1))) };
      if (d === 0) break;
    }
  }
  return best.g;
}

/** a client point in page coordinates 0..1 */
export function inPage(pageEl: HTMLElement, x: number, y: number): [number, number] {
  const r = pageEl.getBoundingClientRect();
  return [Math.max(0, Math.min(1, (x - r.left) / r.width)), Math.max(0, Math.min(1, (y - r.top) / r.height))];
}

/* ---------------------------------------------------------------- the text under a pointer */
interface Run {
  node: Text;
  r: DOMRect;
}
export interface TextPos {
  i: number;
  off: number;
}

/**
 * Marking text by dragging over it, the same for mouse, finger and Pencil (iPadOS only selects after a long press).
 * Works on the boxes of the text layer's runs, so it doesn't matter what lies on top of the text. Whole words.
 */
export class TextPicker {
  private runs: Run[] = [];
  constructor(private pageEl: HTMLElement) {
    const layer = pageEl.querySelector('.textLayer');
    if (!layer) return;
    const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const node = w.currentNode as Text;
      if (!node.data.trim() || !node.parentElement) continue;
      this.runs.push({ node, r: node.parentElement.getBoundingClientRect() });
    }
  }
  /** is there text right under the point? */
  on(x: number, y: number, pad = 3) {
    return this.runs.some(({ r }) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad);
  }
  /** the nearest character (lines count more than columns) */
  at(x: number, y: number): TextPos | null {
    let best = -1, bd = Infinity;
    this.runs.forEach(({ r }, i) => {
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const d = dy * 4 + dx;
      if (d < bd) (bd = d), (best = i);
    });
    if (best < 0) return null;
    const { node } = this.runs[best];
    const range = document.createRange();
    let lo = 0, hi = node.data.length;
    // the first character whose right edge is past the point
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      range.setStart(node, 0);
      range.setEnd(node, m + 1);
      if (range.getBoundingClientRect().right < x) lo = m + 1;
      else hi = m;
    }
    return { i: best, off: lo };
  }
  /** the words from one position to another */
  between(a: TextPos, b: TextPos): { text: string; rects: PageRect[] } {
    if (a.i > b.i || (a.i === b.i && a.off > b.off)) [a, b] = [b, a];
    const box = this.pageEl.getBoundingClientRect();
    const rects: PageRect[] = [];
    let text = '';
    const word = /[\p{L}\p{N}\p{M}]/u;
    for (let i = a.i; i <= b.i; i++) {
      const { node, r } = this.runs[i];
      const s = node.data;
      let from = i === a.i ? Math.min(a.off, s.length) : 0;
      let to = i === b.i ? Math.min(b.off + 1, s.length) : s.length;
      if (i === a.i) while (from > 0 && word.test(s[from - 1]) && word.test(s[from] ?? '')) from--;
      if (i === b.i) while (to < s.length && word.test(s[to]) && word.test(s[to - 1] ?? '')) to++;
      while (from < to && /\s/.test(s[from])) from++;
      while (to > from && /\s/.test(s[to - 1])) to--;
      if (from >= to) continue;
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, to);
      for (const c of range.getClientRects()) rects.push([(c.left - box.left) / box.width, (c.top - box.top) / box.height, c.width / box.width, c.height / box.height]);
      const prev = i > a.i ? this.runs[i - 1].r : null;
      const newLine = !!prev && Math.abs(prev.top - r.top) > r.height * 0.5;
      if (text && (newLine || (prev && r.left - prev.right > 1) || /\s$/.test(this.runs[i - 1].node.data) || /^\s/.test(s))) text += ' ';
      text += s.slice(from, to);
    }
    return { text: text.replace(/\s+/g, ' ').trim(), rects: lineRects(rects) };
  }
  /** the line of text at a point, as the label of a link's end ('' = no text there) */
  lineAt(x: number, y: number): string {
    if (!this.on(x, y, 6)) return '';
    const p = this.at(x, y);
    return p ? this.runs[p.i].node.data.replace(/\s+/g, ' ').trim().slice(0, 90) : '';
  }
}

/* ---------------------------------------------------------------- cut-outs */
/** an area of a page as a sharp picture, with the ink drawn on it */
export async function cutOut(doc: PDFDocumentProxy, pageNo: number, rect: PageRect, ink: InkStroke[]): Promise<Blob> {
  const page = await doc.getPage(pageNo);
  const v1 = page.getViewport({ scale: 1 });
  const scale = Math.max(1, Math.min(4, 1400 / (rect[2] * v1.width), 1800 / (rect[3] * v1.height)));
  const W = v1.width * scale, H = v1.height * scale;
  const x = rect[0] * W, y = rect[1] * H;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(rect[2] * W));
  c.height = Math.max(1, Math.round(rect[3] * H));
  await page.render({ canvas: c, viewport: page.getViewport({ scale, offsetX: -x, offsetY: -y }), background: '#ffffff' }).promise;
  const ctx = c.getContext('2d')!;
  ctx.setTransform(W / 1000, 0, 0, W / 1000, -x, -y);
  for (const s of ink)
    for (const p of inkPaths(s, H / W)) {
      const path = new Path2D(p.d);
      ctx.globalAlpha = p.opacity;
      ctx.globalCompositeOperation = p.blend === 'multiply' ? 'multiply' : 'source-over';
      if (p.mode === 'fill') {
        ctx.fillStyle = p.color;
        ctx.fill(path);
      } else {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.width ?? 1;
        ctx.lineCap = p.cap ?? 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(path);
      }
    }
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made'))), 'image/png'));
}

/** the page's text runs where they lie, in page coordinates (picture cards read their answers from them) */
export async function pageRuns(doc: PDFDocumentProxy, pageNo: number): Promise<TextRun[]> {
  const page = await doc.getPage(pageNo);
  const v = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  return tc.items.flatMap((t) => {
    if (!('str' in t) || !t.str.trim()) return [];
    const [x, y] = v.convertToViewportPoint(t.transform[4], t.transform[5]);
    const h = Math.abs(t.height || 12);
    return [{ str: t.str, r: [x / v.width, (y - h) / v.height, t.width / v.width, h / v.height] as PageRect }];
  });
}

/** where words appear in a PDF: one range per hit line (for folding everything else away) */
export async function searchRanges(doc: PDFDocumentProxy, q: string): Promise<[number, number][]> {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const pages = await Promise.all(
    Array.from({ length: doc.numPages }, async (_, i) => {
      const page = await doc.getPage(i + 1);
      const v = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = tc.items.filter((t): t is Extract<typeof t, { str: string }> => 'str' in t);
      // joined, so words split over two runs are found too
      let all = '';
      const starts = items.map((t) => {
        const at = all.length;
        all += t.str + (t.hasEOL ? ' ' : '');
        return at;
      });
      all = all.toLowerCase();
      const out: [number, number][] = [];
      for (let k = all.indexOf(needle); k >= 0; k = all.indexOf(needle, k + needle.length)) {
        let n = starts.length - 1;
        while (n > 0 && starts[n] > k) n--;
        const [, vy] = v.convertToViewportPoint(items[n].transform[4], items[n].transform[5]);
        const h = Math.abs(items[n].height || 12);
        const top = Math.max(0, Math.min(0.99, (vy - h) / v.height));
        out.push([i + top, i + Math.min(1, top + (h * 1.3) / v.height)]);
      }
      return out;
    }),
  );
  return pages.flat();
}
